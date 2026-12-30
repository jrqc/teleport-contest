// tools/livesnap/rewrite.mjs: a Livesnap record rewritten in the ways phase2/state/FIELDS.md and
// livesnap.schema.json allow a writer, each of which must import as the record itself does:
//   - explicit:  every member that has a schema default written out (FIELDS.md 1: "A writer MAY
//                emit an explicit default in non-canonical JSON"), map columns included;
//   - canonical: every member equal to its default left out, and every constant map column;
//   - shuffled:  every object's members in another order (FIELDS.md 1: member order is
//                irrelevant in maps; JSON objects carry none);
//   - optional:  every field FIELDS.md marks O (optional, with non-gameplay absence semantics) left out;
//   - no-presentation: the bundle without its presentation part (manifest.presentation is O);
//   - extensions: each `extensions` map's members in reverse order;
//   - decimals:  the record as JSON text with every integer written as N.0, parsed again;
//   - frozen:    the record deep-frozen, so an import that writes into its argument throws.
// The default walk is this file's own, not the adapter's (js/adapter/livesnap/schema.js): it
// takes a union's arm by validating against it (tools/livesnap/schema.mjs), so the two share no
// heuristic. A module-added type ("mod:...") fits where its like type does, so an arm is not
// ruled out by a mismatch that names one.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib.mjs';
import { SCHEMA, resolve, validate } from './schema.mjs';
import { rng } from '../fuzz/gen.mjs';

export const VARIANTS = ['explicit', 'canonical', 'shuffled', 'optional', 'no-presentation', 'extensions', 'decimals', 'frozen'];

const CELLS = 80 * 21;   // a map column (FIELDS.md 8.2)
const objectLike = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const jsonEqual = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : objectLike(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);

/** Whether `value` is an instance of `node`, but for added types. */
function matches(node, value) {
    const errors = [];
    validate(node, value, '', errors, []);
    return errors.every(({ at, why }) => /"mod:|mod:/.test(why) || /mod:/.test(at));
}

/** The schema nodes that apply to `value` under `node`: itself, its $ref, allOf, the matching arm, a matching if's then. */
function applying(node, value, out = []) {
    if (!node || typeof node !== 'object') return out;
    out.push(node);
    if (node.$ref) applying(resolve(node.$ref), value, out);
    for (const sub of node.allOf ?? []) applying(sub, value, out);
    for (const keyword of ['oneOf', 'anyOf']) {
        if (!node[keyword]) continue;
        const arm = node[keyword].find((candidate) => matches(candidate, value));
        if (arm) applying(arm, value, out);
    }
    if (node.if && node.then && matches(node.if, value)) applying(node.then, value, out);
    return out;
}
/** A member schema's declared value for `keyword` ('default' or 'x-livesnap-columnDefault'), past its $refs. */
function declared(node, keyword) {
    for (let n = node; n; n = n.$ref ? resolve(n.$ref) : null) if (keyword in n) return { value: n[keyword] };
    return null;
}

/** `value` under schema `node`, with defaults written out (mode 'explicit'), left out ('canonical'), or its O fields left out ('optional'). */
function rewriteDefaults(node, value, mode) {
    const nodes = applying(node, value);
    if (Array.isArray(value)) {
        const items = nodes.find((n) => n.items)?.items;
        return items ? value.map((item) => rewriteDefaults(items, item, mode)) : value;
    }
    if (!objectLike(value)) return value;
    const members = new Map();
    for (const n of nodes) for (const [name, member] of Object.entries(n.properties ?? {})) if (!members.has(name)) members.set(name, member);
    const rest = nodes.find((n) => typeof n.additionalProperties === 'object')?.additionalProperties;
    const required = new Set(nodes.flatMap((n) => n.required ?? []));
    const out = {};
    for (const [name, item] of Object.entries(value)) {
        if (mode === 'optional' && members.has(name) && OPTIONAL.has(name) && !required.has(name) && !declared(members.get(name), 'default')) continue;
        const member = members.get(name) ?? rest;
        const written = member ? rewriteDefaults(member, item, mode) : item;
        if (mode === 'canonical' && members.has(name)) {
            const fallback = declared(member, 'default');
            if (fallback && jsonEqual(written, fallback.value)) continue;
            const column = declared(member, 'x-livesnap-columnDefault');
            if (column && Array.isArray(written) && written.every((cell) => jsonEqual(cell, column.value))) continue;
        }
        out[name] = written;
    }
    if (mode === 'explicit') {
        for (const [name, member] of members) {
            if (name in out) continue;
            const fallback = declared(member, 'default');
            const column = declared(member, 'x-livesnap-columnDefault');
            if (fallback) out[name] = structuredClone(fallback.value);
            else if (column) out[name] = new Array(CELLS).fill(column.value);
        }
    }
    return out;
}

/**
 * The field names FIELDS.md marks O (optional, non-gameplay absence semantics) in its tables, but
 * two: `presentation` (the no-presentation variant drops the part with its reference) and
 * `boundaryReseeding`, whose absence "disables the mode".
 */
const OPTIONAL = new Set([...readFileSync(path.join(ROOT, 'phase2/state/FIELDS.md'), 'utf8')
    .matchAll(/^\| `([A-Za-z0-9_]+)` \| [^|]+ \| O\b[^|]*\|/gm)].map((m) => m[1]).filter((name) => name !== 'presentation' && name !== 'boundaryReseeding'));

function shuffled(value, r) {
    if (Array.isArray(value)) return value.map((item) => shuffled(item, r));
    if (!objectLike(value)) return value;
    const entries = Object.entries(value);
    for (let i = entries.length - 1; i > 0; i--) { const j = r.int(i + 1); [entries[i], entries[j]] = [entries[j], entries[i]]; }
    return Object.fromEntries(entries.map(([name, item]) => [name, shuffled(item, r)]));
}

function extensionsReversed(value) {
    if (Array.isArray(value)) return value.map(extensionsReversed);
    if (!objectLike(value)) return value;
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [name,
        name === 'extensions' && objectLike(item) ? Object.fromEntries(Object.entries(item).reverse().map(([k, v]) => [k, extensionsReversed(v)])) : extensionsReversed(item)]));
}

/** JSON text with every integer written as N.0. */
function decimalText(value) {
    if (Array.isArray(value)) return `[${value.map(decimalText).join(',')}]`;
    if (objectLike(value)) return `{${Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}:${decimalText(v)}`).join(',')}}`;
    if (Number.isInteger(value)) return `${value}.0`;
    return JSON.stringify(value);
}

function deepFreeze(value) {
    if (value !== null && typeof value === 'object') { for (const item of Object.values(value)) deepFreeze(item); Object.freeze(value); }
    return value;
}

/** Record `record` (plain JSON) rewritten as `variant`. */
export function rewrite(record, variant, seed = 1) {
    const copy = structuredClone(record);
    switch (variant) {
    case 'explicit': case 'canonical': case 'optional': return { ...copy, game: rewriteDefaults(SCHEMA.$defs.bundle, copy.game, variant) };
    case 'shuffled': return shuffled(copy, rng(seed * 31 + 7));
    case 'no-presentation': delete copy.game.manifest.presentation; delete copy.game.parts.presentation; return copy;
    case 'extensions': return extensionsReversed(copy);
    case 'decimals': return JSON.parse(decimalText(copy));
    case 'frozen': return deepFreeze(copy);
    default: throw new RangeError(`unknown variant ${variant}`);
    }
}
export { OPTIONAL };
