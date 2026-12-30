// tools/livesnap/schema.mjs: checks a Livesnap session record as the judge validates an export
// (phase2/state/FIELDS.md section 0: "a record that fails validation fails that export").
//
//   - the closed mazes-phase2-session-3 envelope (format, config, settings, game: FIELDS.md section 0);
//   - game against phase2/state/livesnap.schema.json's bundle, with a JSON Schema 2020-12
//     validator for exactly the keywords that schema uses. A keyword it does not know throws, so
//     a new schema cannot be checked only in part without anyone noticing;
//   - the schema's own extensions: x-livesnap-maximum (a decimal string's bound) and
//     x-livesnap-targetKinds (the kinds an entity reference may name);
//   - every entity $ref resolves (FIELDS.md: "#/entities/<kind>/<id>" in its own part,
//     "<partId>#/entities/<kind>/<id>" in another);
//   - a module's added object or monster type "is valid in exactly the schema positions where
//     its like type is" (FIELDS.md, Added types): the game is validated as if each added key,
//     as a value or as a map key, were its like type (the modules extension's own lists of
//     {key, like} are left as they are).
//   - the authority.json facts that read plainly off the record: game identity and current
//     level copies, object ownership (each object's placement is listed exactly once, in its
//     own index and in no other), floor piles (each floor object once, in the pile at its
//     position) and level monster order (each top-level monster of the part exactly once).
// Not checked: the other authority facts (equipment bits, timers, lights, bills, the tutorial)
// and the derivations table.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { ROOT } from './lib.mjs';

export const SCHEMA = JSON.parse(readFileSync(path.join(ROOT, 'phase2/state/livesnap.schema.json'), 'utf8'));

/** Keywords that only annotate: they never make a value invalid. */
const ANNOTATIONS = new Set(['$schema', '$id', '$defs', '$comment', 'title', 'description', 'default', 'examples',
    'x-livesnap-default', 'x-livesnap-columnDefault', 'x-livesnap-historicalKind']);
const KEYWORDS = new Set(['type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const', '$ref',
    'oneOf', 'anyOf', 'allOf', 'if', 'then', 'minimum', 'maximum', 'pattern', 'minItems', 'maxItems', 'minLength',
    'maxLength', 'uniqueItems', 'propertyNames', 'x-livesnap-maximum', 'x-livesnap-targetKinds', ...ANNOTATIONS]);

const ENTITY_REF = /^([A-Za-z][A-Za-z0-9._:-]*)?#\/entities\/([A-Za-z]+)\/(.+)$/;
const patterns = new Map();
const pattern = (source) => patterns.get(source) ?? patterns.set(source, new RegExp(source, 'u')).get(source);

/** The schema at a local JSON pointer ("#/$defs/x"). */
export function resolve(ref) {
    if (!ref.startsWith('#/')) throw new Error(`schema: $ref ${ref} is not local`);
    return ref.slice(2).split('/').reduce((node, key) => node[key.replace(/~1/g, '/').replace(/~0/g, '~')], SCHEMA);
}

function typeOf(value) {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'array';
    if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
    return typeof value;
}
const hasType = (value, type) => typeOf(value) === type || (type === 'number' && typeof value === 'number');
/** JSON text with sorted keys: equal for equal JSON values (uniqueItems). */
const canonical = (value) => JSON.stringify(value, (_, v) => (v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v));

/**
 * Validate `value` against `schema`; push {at, why} errors. `refs` collects every entity
 * reference met in a schema position, with the kinds the schema allows it to name.
 */
export function validate(schema, value, at, errors, refs) {
    if (schema === true) return;
    if (schema === false) return void errors.push({ at, why: 'no value is allowed here' });
    for (const keyword of Object.keys(schema)) {
        if (!KEYWORDS.has(keyword)) throw new Error(`schema: keyword ${keyword} is not supported (at ${at})`);
    }
    const fail = (why) => errors.push({ at, why });
    if (schema.$ref) validate(resolve(schema.$ref), value, at, errors, refs);
    if (schema.type !== undefined) {
        const types = [].concat(schema.type);
        if (!types.some((type) => hasType(value, type))) return fail(`is ${typeOf(value)}, not ${types.join(' or ')}`);
    }
    if (schema.const !== undefined && !isDeepStrictEqual(value, schema.const)) fail(`is not ${JSON.stringify(schema.const)}`);
    if (schema.enum && !schema.enum.some((member) => isDeepStrictEqual(value, member))) {
        fail(`${JSON.stringify(value)} is not one of ${schema.enum.length} values${schema.enum.length < 8 ? ` (${schema.enum.join(', ')})` : ''}`);
    }
    if (typeof value === 'number') {
        if (schema.minimum !== undefined && value < schema.minimum) fail(`${value} < minimum ${schema.minimum}`);
        if (schema.maximum !== undefined && value > schema.maximum) fail(`${value} > maximum ${schema.maximum}`);
    }
    if (typeof value === 'string') {
        const length = [...value].length;   // code points, as JSON Schema counts them
        if (schema.minLength !== undefined && length < schema.minLength) fail(`length ${length} < ${schema.minLength}`);
        if (schema.maxLength !== undefined && length > schema.maxLength) fail(`length ${length} > ${schema.maxLength}`);
        if (schema.pattern !== undefined && !pattern(schema.pattern).test(value)) fail(`${JSON.stringify(value)} does not match ${schema.pattern}`);
        if (schema['x-livesnap-maximum'] !== undefined && /^\d+$/.test(value) && BigInt(value) > BigInt(schema['x-livesnap-maximum'])) {
            fail(`${value} > x-livesnap-maximum ${schema['x-livesnap-maximum']}`);
        }
    }
    if (Array.isArray(value)) {
        if (schema.minItems !== undefined && value.length < schema.minItems) fail(`${value.length} items < ${schema.minItems}`);
        if (schema.maxItems !== undefined && value.length > schema.maxItems) fail(`${value.length} items > ${schema.maxItems}`);
        if (schema.uniqueItems && new Set(value.map(canonical)).size !== value.length) fail('items are not unique');
        if (schema.items !== undefined) value.forEach((item, i) => validate(schema.items, item, `${at}/${i}`, errors, refs));
    }
    if (typeOf(value) === 'object') {
        for (const key of schema.required ?? []) if (!Object.hasOwn(value, key)) fail(`lacks required ${key}`);
        for (const [key, member] of Object.entries(value)) {
            if (schema.propertyNames !== undefined) validate(schema.propertyNames, key, `${at}/${key} (name)`, errors, refs);
            if (schema.properties && Object.hasOwn(schema.properties, key)) validate(schema.properties[key], member, `${at}/${key}`, errors, refs);
            else if (schema.additionalProperties !== undefined) validate(schema.additionalProperties, member, `${at}/${key}`, errors, refs);
        }
        if (schema['x-livesnap-targetKinds'] && typeof value.$ref === 'string') refs.push({ at, ref: value.$ref, kinds: schema['x-livesnap-targetKinds'] });
        else if (typeof value.$ref === 'string' && ENTITY_REF.test(value.$ref) && schema.$ref === '#/$defs/entityRef') refs.push({ at, ref: value.$ref, kinds: null });
    }
    for (const sub of schema.allOf ?? []) validate(sub, value, at, errors, refs);
    if (schema.if !== undefined) {
        const trial = [];
        validate(schema.if, value, at, trial, []);
        if (!trial.length && schema.then !== undefined) validate(schema.then, value, at, errors, refs);
    }
    for (const [keyword, exactlyOne] of [['anyOf', false], ['oneOf', true]]) {
        if (!schema[keyword]) continue;
        const tried = schema[keyword].map((sub) => { const e = [], r = []; validate(sub, value, at, e, r); return { e, r }; });
        const passed = tried.filter((t) => !t.e.length);
        if (passed.length === 1 || (!exactlyOne && passed.length)) refs.push(...passed[0].r);
        else if (passed.length > 1) fail(`matches ${passed.length} branches of oneOf`);
        else {
            // No branch matched: report the branch that came closest.
            const best = tried.reduce((a, b) => (b.e.length < a.e.length ? b : a));
            fail(`matches no branch of ${keyword}; nearest branch:`);
            errors.push(...best.e.map((e) => ({ ...e, why: `  ${e.why}` })));
        }
    }
}

const MODULES = 'ai.mazesofmenace.phase2.modules.v1';
/** A copy of the bundle with every added type key read as its like type (outside the modules extension). */
function asLikeTypes(game) {
    const extension = game?.parts?.global?.extensions?.[MODULES];
    const like = new Map([...(extension?.objectTypes ?? []), ...(extension?.monsterTypes ?? [])].map((t) => [t.key, t.like]));
    if (!like.size) return game;
    const swap = (value) => (typeof value === 'string' && like.has(value) ? like.get(value) : value);
    const copy = (value, inExtension) => {
        if (Array.isArray(value)) return value.map((item) => copy(item, inExtension));
        if (!value || typeof value !== 'object') return inExtension ? value : swap(value);
        return Object.fromEntries(Object.entries(value).map(([key, member]) => (inExtension || key === MODULES
            ? [key, copy(member, true)] : [swap(key), copy(member, false)])));
    };
    return copy(game, false);
}

/** Every problem of a session record, as {at, why}; [] for a record the judge would take. */
export function checkRecord(record) {
    const errors = [], refs = [];
    const closed = (object, at, allowed) => {
        for (const key of Object.keys(object ?? {})) if (!allowed.includes(key)) errors.push({ at, why: `has ${key}, not allowed` });
    };
    if (record?.format !== 'mazes-phase2-session-3') errors.push({ at: '/format', why: `is ${JSON.stringify(record?.format)}` });
    closed(record, '', ['format', 'config', 'settings', 'game']);
    closed(record?.config, '/config', ['seed', 'datetime', 'tzOffset', 'nethackrc', 'jsModules', 'unix_username', 'configfile_path']);
    if (!Number.isSafeInteger(record?.config?.seed)) errors.push({ at: '/config/seed', why: 'is not a safe integer' });
    if (!/^\d{14}$/.test(record?.config?.datetime ?? '')) errors.push({ at: '/config/datetime', why: 'is not YYYYMMDDhhmmss' });
    if (!Number.isInteger(record?.config?.tzOffset)) errors.push({ at: '/config/tzOffset', why: 'is not an integer' });
    if (typeof record?.config?.nethackrc !== 'string') errors.push({ at: '/config/nethackrc', why: 'is not a string' });
    if (record?.config && Object.hasOwn(record.config, 'jsModules') && !record.config.jsModules?.length) {
        errors.push({ at: '/config/jsModules', why: 'is present but empty (FIELDS.md: omitted, never [])' });
    }
    closed(record?.settings, '/settings', ['historyEnabled']);
    if (typeof record?.settings?.historyEnabled !== 'boolean') errors.push({ at: '/settings/historyEnabled', why: 'is not a boolean' });
    validate(SCHEMA.$defs.bundle, asLikeTypes(record?.game), '/game', errors, refs);
    const parts = record?.game?.parts ?? {};
    for (const { at, ref, kinds } of refs) {
        const match = ENTITY_REF.exec(ref);
        if (!match) continue;   // the pattern error is already reported
        const [, partId, kind, id] = match;
        const part = partId ? parts[partId] : parts[at.split('/')[3]];
        if (kinds && !kinds.includes(kind)) errors.push({ at, why: `$ref ${ref} names a ${kind} entity; allowed: ${kinds.join(', ')}` });
        if (!part?.entities?.[kind]?.[id]) errors.push({ at, why: `$ref ${ref} does not resolve` });
    }
    if (!errors.length) authorityProblems(record.game, errors);
    return errors;
}

/** The authority.json facts named at the top of this file; run on a record that passed the schema. */
function authorityProblems(game, errors) {
    const { manifest, parts } = game;
    const global = parts.global;
    const fail = (at, why) => errors.push({ at, why });
    if (global.identity?.gameId !== manifest.gameId) fail('/game/manifest/gameId', 'differs from global identity.gameId');
    if (global.hero.level !== manifest.currentLevel) fail('/game/manifest/currentLevel', 'differs from global hero.level');
    if (!manifest.levels.some((level) => level.levelId === manifest.currentLevel)) fail('/game/manifest/currentLevel', 'is not a listed level');
    // Every object of the game, by id (ids are game-wide), with the part that holds it.
    const objects = new Map();
    for (const [partId, part] of Object.entries(parts)) {
        for (const [id, object] of Object.entries(part.entities?.objects ?? {})) {
            if (objects.has(id)) fail(`/game/parts/${partId}/entities/objects/${id}`, `is also in part ${objects.get(id).partId}`);
            objects.set(id, { partId, object });
        }
    }
    const idOf = (entry) => (typeof entry === 'string' ? entry : entry.$ref.split('/').pop());
    // Each ownership index's entries, as "index name: object id" -> times listed.
    const listed = new Map();
    const list = (index, entries) => { for (const entry of entries ?? []) { const key = `${index}: ${idOf(entry)}`; listed.set(key, (listed.get(key) ?? 0) + 1); } };
    list('hero inventory', global.hero.inventory);
    list('migrating', global.ordering?.migratingObjects);
    list('bill', global.ordering?.billObjects);
    for (const [partId, part] of Object.entries(parts)) {
        list(`${partId} floor`, part.ordering?.floorObjects);
        list(`${partId} buried`, part.ordering?.buriedObjects);
        for (const [id, monster] of Object.entries(part.entities?.monsters ?? {})) list(`monster ${id}`, monster.inventory);
        for (const [id, object] of Object.entries(part.entities?.objects ?? {})) list(`container ${id}`, object.contents);
    }
    const owner = ({ placement }) => ({
        'hero-inventory': 'hero inventory', migrating: 'migrating', 'shop-bill': 'bill',
        floor: `${placement.level} floor`, buried: `${placement.level} buried`,
        'monster-inventory': `monster ${placement.monster?.$ref.split('/').pop()}`,
        contained: `container ${placement.container?.$ref.split('/').pop()}`,
    })[placement.kind] ?? null;   // free and deleted objects are in no index
    const owned = new Set();
    for (const [id, { partId, object }] of objects) {
        const index = owner(object);
        if (index === null) continue;
        owned.add(`${index}: ${id}`);
        const times = listed.get(`${index}: ${id}`) ?? 0;
        if (times !== 1) fail(`/game/parts/${partId}/entities/objects/${id}`, `placement ${object.placement.kind}: listed ${times} times in ${index}`);
    }
    for (const key of listed.keys()) if (!owned.has(key)) fail('/game', `${key} is listed, but the object's placement is elsewhere or it does not exist`);
    // Floor piles and level monster order.
    for (const [partId, part] of Object.entries(parts)) {
        if (!part.levelId) continue;
        const inPiles = new Map();
        for (const pile of part.ordering?.piles ?? []) for (const id of pile.objects) inPiles.set(id, [...(inPiles.get(id) ?? []), pile.at.join(',')]);
        for (const id of part.ordering?.floorObjects ?? []) {
            const at = objects.get(id)?.object.position?.join(',');
            const piles = inPiles.get(id) ?? [];
            if (piles.length !== 1 || piles[0] !== at) fail(`/game/parts/${partId}/ordering/piles`, `floor object ${id} at ${at} is in piles at [${piles.join('; ')}]`);
        }
        const order = part.ordering?.monsters ?? [];
        const monsters = Object.keys(part.entities?.monsters ?? {});
        const counts = new Map(order.map((id) => [id, order.filter((other) => other === id).length]));
        for (const id of monsters) if (counts.get(id) !== 1) fail(`/game/parts/${partId}/ordering/monsters`, `${id} occurs ${counts.get(id) ?? 0} times`);
        for (const id of order) if (!monsters.includes(id)) fail(`/game/parts/${partId}/ordering/monsters`, `${id} is not a monster of the part`);
    }
}
