// js/adapter/extensions/types.js: the object and monster types and the artifacts modules declare
// (phase2/extensions/API.md, section 2: "export const content", "content.artifacts" and "Types
// made like a native one").
//
// Once every enabled module's install(api) has run, its types are built: each a copy of the
// native type it is `like`, then the module's overrides. They go after NetHack's own, objects
// from NUM_OBJECTS (481) and monsters from NUMMONS (383), the modules in config.jsModules
// order and each list in array order, so the same modules always give the same indexes.
// NetHack's loops over types stop at NUM_OBJECTS and NUMMONS: a module type is never random,
// never genocided, never shuffled and never listed as a discovery. It is drawn with the glyph
// of its `like` type (patch 011). Artifacts follow NetHack's own in its artifact tables (patch
// 020). None of it draws a random number.
import { andu64, notu64, oru64 } from '../../crt/int.js';
import { adoptElements, cstrFromText, cstrToText } from '../../crt/mem.js';
import { artiname, p2_add_artifact, p2_reset_artifacts } from '../../nh/artifact.js';
import { NROFARTIFACTS } from '../../nh/hack.h.js';
import { AD, AT } from '../../nh/monattk.h.js';
import { G_GENO, G_NOCORPSE, G_NOGEN, G_UNIQ, M1, MR, MS, NEUTRAL } from '../../nh/monflag.h.js';
import { COIN_CLASS, POTION_CLASS, RING_CLASS, SCROLL_CLASS, SPBOOK_CLASS, VENOM_CLASS, WAND_CLASS } from '../../nh/defsym.h.js';
import { materialnm, svm } from '../../nh/decl.js';
import { mstrength } from '../../nh/mondata.js';
import { mons } from '../../nh/monst.js';
import { NODIR, NUM_OBJECTS } from '../../nh/objclass.h.js';
import { CHEST, HEAVY_IRON_BALL, IRON_CHAIN, LARGE_BOX, SPE_NOVEL } from '../../nh/objects.h.js';
import { obj_descr, objects } from '../../nh/objects.js';
import { P2_ARTIFACTS } from '../../nh/p2.h.js';
import { NUMMONS } from '../../nh/permonst.h.js';
import * as T from '../../nh/types.js';
import { colorIndex } from './descriptions.js';
import { ModuleRefused } from './modules.js';

/** Index -> { spec, like, module } of each module type, for the host's later questions. */
export const moduleObjects = new Map();
export const moduleMonsters = new Map();
/** Artifact number -> { spec, module, name (the C string artilist holds) } of each module artifact. */
export const moduleArtifacts = new Map();

// The type tables as NetHack made them: its own types, then a terminator record, which follows
// the module types while there are any. (mvitals has one record per type and no terminator.)
const TABLES = [[objects, NUM_OBJECTS], [obj_descr, NUM_OBJECTS], [mons, NUMMONS]]
    .map(([table, count]) => ({ table, count, terminator: table[count] }));

/** A new game, or the session's end: the tables hold NetHack's own types only. */
export function resetTypes() {
    for (const { table, count, terminator } of TABLES) {
        table.length = count;
        table.push(terminator);
        adoptElements(table, count);
    }
    svm.mvitals.length = NUMMONS;
    p2_reset_artifacts();
    moduleObjects.clear();
    moduleMonsters.clear();
    moduleArtifacts.clear();
}

/**
 * The native type a module type is made like: drawn with its glyph (display.h's glyph macros,
 * patch 011), and a box when it is a large box or a chest (obj.h, patch 017).
 */
export const objectLike = (index) => moduleObjects.get(index)?.like ?? index;
export const monsterLike = (index) => moduleMonsters.get(index)?.like ?? index;

/** The spec a module declared object type `index` with, or undefined for a native type. */
export const objectSpec = (index) => moduleObjects.get(index)?.spec;

/** The number of object and monster types, module types included. */
export const objectCount = () => objects.length - 1;
export const monsterCount = () => mons.length - 1;

// ---- names ----

/** An object type's name as the game prints it: "potion of water", "wand of striking", "novel". */
const PREFIXES = new Map([[POTION_CLASS, 'potion of '], [RING_CLASS, 'ring of '], [SCROLL_CLASS, 'scroll of '],
    [SPBOOK_CLASS, 'spellbook of '], [WAND_CLASS, 'wand of ']]);
// (the types are built before init_objects() sets oc_name_idx: obj_descr[] is in type order)
function printedObjectName(otyp) {
    const name = obj_descr[otyp].oc_name;
    if (!name) return null;
    return (otyp === SPE_NOVEL ? '' : PREFIXES.get(objects[otyp].oc_class) ?? '') + cstrToText(name);
}

/** A monster's names (male, female, neutral) as text. */
const monsterNames = (record) => record.pmnames.filter((name) => name).map((name) => cstrToText(name));

/** The name a spec gives its type, or its id's name: "quendor:stone_guardian" -> "stone guardian". */
const typeName = (spec) => spec.name ?? spec.id.slice(spec.id.indexOf(':') + 1).replace(/_/g, ' ');

// ---- checks ----

const PLAIN = /^[ -~]+$/;
function checkRange(spec, field, low, high, refuse) {
    const value = spec[field];
    if (value !== undefined && !(Number.isInteger(value) && value >= low && value <= high)) {
        refuse(`${spec.id}: ${field} is an integer from ${low} to ${high}`);
    }
}
function checkName(spec, name, taken, refuse) {
    if (typeof name !== 'string' || name.length < 1 || name.length > 40 || name.includes(':') || !PLAIN.test(name)) {
        refuse(`${spec.id}: its name has 1 to 40 printable characters and no ':'`);
    }
    if (taken.has(name.toLowerCase())) refuse(`${spec.id}: the name '${name}' is taken`);
}

// ---- objects ----

/** objclass.oc_material of a materialnm word ("wooden", "gold", "plastic"). */
function materialIndex(word) {
    return materialnm.findIndex((name) => name && cstrToText(name) === word);
}

/** The rules a spec may add: fixed (a fixture's line), holds (a box's) and invokable. */
function checkObjectRules(spec, like, refuse) {
    const { fixed, holds, invokable } = spec;
    if (fixed !== undefined && !(typeof fixed === 'string' && fixed.length <= 80 && PLAIN.test(fixed))) {
        refuse(`${spec.id}: fixed is a line of 1 to 80 printable characters`);
    }
    if (holds !== undefined && typeof holds !== 'boolean') refuse(`${spec.id}: holds is true or false`);
    if (holds !== undefined && like !== LARGE_BOX && like !== CHEST) refuse(`${spec.id}: only a type made like 'large box' or 'chest' says what it holds`);
    if (invokable !== undefined && typeof invokable !== 'boolean') refuse(`${spec.id}: invokable is true or false`);
}

function buildObject(spec, index, taken, refuse) {
    const like = [...Array(NUM_OBJECTS).keys()].find((otyp) => printedObjectName(otyp) === spec.like);
    if (like === undefined) refuse(`${spec.id}: like '${spec.like}' is no NetHack object`);
    const prototype = objects[like];
    if ((prototype.oc_class === SPBOOK_CLASS && like !== SPE_NOVEL) || prototype.oc_class === COIN_CLASS
        || prototype.oc_class === VENOM_CLASS || like === HEAVY_IRON_BALL || like === IRON_CHAIN) {
        refuse(`${spec.id}: no type may be made like '${spec.like}'`);
    }
    const name = typeName(spec);
    checkName(spec, name, taken, refuse);
    checkRange(spec, 'weight', 0, 30000, refuse);
    checkRange(spec, 'cost', 0, 30000, refuse);
    const material = spec.material === undefined ? prototype.oc_material : materialIndex(spec.material);
    if (material < 0) refuse(`${spec.id}: material '${spec.material}' is no NetHack material`);
    checkObjectRules(spec, like, refuse);
    taken.add(name.toLowerCase());

    const record = new T.objclass();
    record.$copyFrom(prototype);
    Object.assign(record, {
        oc_name_idx: index, oc_descr_idx: index, oc_uname: null, oc_name_known: 1, oc_encountered: 1,
        oc_prob: 0, oc_unique: 0, oc_material: material,
        oc_weight: spec.weight ?? prototype.oc_weight, oc_cost: spec.cost ?? prototype.oc_cost,
    });
    if (prototype.oc_class === WAND_CLASS) record.oc_dir = NODIR;
    const descr = new T.objdescr();
    descr.oc_name = cstrFromText(name);
    return { record, descr, like };
}

// ---- artifacts ----

/**
 * Module artifact `spec` of module `module`, { id, object, name, cost?, identified? }, added to
 * NetHack's artifact tables after the ones before it.
 */
function buildArtifact(spec, module, taken, refuse) {
    const otyp = typeIndex(moduleObjects, spec.object);
    if (otyp === undefined || moduleObjects.get(otyp).module !== module) {
        refuse(`${spec.id}: object '${spec.object}' is none of the module's own object types`);
    }
    checkName(spec, spec.name, taken, refuse);
    checkRange(spec, 'cost', 0, 100000, refuse);
    if (spec.identified !== undefined && typeof spec.identified !== 'boolean') refuse(`${spec.id}: identified is true or false`);
    taken.add(spec.name.toLowerCase());
    const name = cstrFromText(spec.name);
    const index = p2_add_artifact(otyp, name, spec.cost ?? objects[otyp].oc_cost, spec.identified ? 1 : 0);
    if (!index) refuse(`${spec.id}: the modules may add at most ${P2_ARTIFACTS} artifacts`);
    moduleArtifacts.set(index, { spec, module, name });
}

// ---- monsters ----

const ATTACK_TYPES = { claw: AT.CLAW, bite: AT.BITE, kick: AT.KICK, butt: AT.BUTT, touch: AT.TUCH,
    sting: AT.STNG, hug: AT.HUGS, spit: AT.SPIT, breath: AT.BREA, gaze: AT.GAZE, tentacle: AT.TENT,
    weapon: AT.WEAP };
const DAMAGE_TYPES = { physical: AD.PHYS, magic_missile: AD.MAGM, fire: AD.FIRE, cold: AD.COLD,
    sleep: AD.SLEE, shock: AD.ELEC, poison: AD.DRST, acid: AD.ACID, blind: AD.BLND, stun: AD.STUN,
    slow: AD.SLOW, paralyze: AD.PLYS, drain_life: AD.DRLI, drain_energy: AD.DREN, wound_legs: AD.LEGS,
    stick: AD.STCK, rust: AD.RUST, confuse: AD.CONF, drain_dexterity: AD.DRDX,
    drain_constitution: AD.DRCO, disease: AD.DISE, decay: AD.DCAY, hallucinate: AD.HALU,
    corrode: AD.CORR };
const RESISTANCES = { fire: MR.FIRE, cold: MR.COLD, sleep: MR.SLEEP, disintegration: MR.DISINT,
    shock: MR.ELEC, poison: MR.POISON, acid: MR.ACID, stone: MR.STONE };
const SOUNDS = { silent: MS.SILENT, bark: MS.BARK, mew: MS.MEW, roar: MS.ROAR, growl: MS.GROWL,
    squeak: MS.SQEEK, squawk: MS.SQAWK, chirp: MS.CHIRP, hiss: MS.HISS, buzz: MS.BUZZ,
    grunt: MS.GRUNT, neigh: MS.NEIGH, moo: MS.MOO, wail: MS.WAIL };
const M1_METALLIVORE = 0x80000000;   // monflag.h (defined in an #ifdef pair, so not among the generated constants)
const DIETS = { none: 0, carnivore: M1.CARNIVORE, herbivore: M1.HERBIVORE, omnivore: M1.OMNIVORE,
    metal: M1_METALLIVORE };
const DIET_FLAGS = oru64(oru64(M1.CARNIVORE, M1.HERBIVORE), M1_METALLIVORE);

/** A flag word with `flag` set or cleared as `on` says (unchanged when `on` is undefined). */
const withFlag = (word, flag, on) => (on === undefined ? word : on ? oru64(word, flag) : andu64(word, notu64(flag)));

function buildMonster(spec, index, taken, refuse) {
    const like = mons.findIndex((record, i) => i < NUMMONS && monsterNames(record).includes(spec.like));
    if (like < 0) refuse(`${spec.id}: like '${spec.like}' is no NetHack monster`);
    const prototype = mons[like];
    if (prototype.geno & G_UNIQ) refuse(`${spec.id}: no type may be made like the unique '${spec.like}'`);
    const name = typeName(spec);
    checkName(spec, name, taken, refuse);
    for (const [field, low, high] of [['level', 0, 49], ['speed', 0, 60], ['ac', -40, 10],
        ['magic_resistance', 0, 100], ['alignment', -20, 20], ['weight', 0, 30000], ['nutrition', 0, 30000]]) {
        checkRange(spec, field, low, high, refuse);
    }
    for (const field of ['flying', 'breathless', 'no_corpse']) {
        if (spec[field] !== undefined && typeof spec[field] !== 'boolean') refuse(`${spec.id}: ${field} is true or false`);
    }
    const choice = (table, field) => {
        if (spec[field] === undefined) return undefined;
        if (!Object.hasOwn(table, spec[field])) refuse(`${spec.id}: ${field} '${spec[field]}' is not one of ${Object.keys(table).join(', ')}`);
        return table[spec[field]];
    };
    const sound = choice(SOUNDS, 'sound'), diet = choice(DIETS, 'diet');
    let color;
    if (spec.color !== undefined) {
        color = colorIndex(spec.color);
        if (color === undefined || ['no color', 'transparent'].includes(spec.color)) refuse(`${spec.id}: color '${spec.color}' is no color name`);
    }
    taken.add(name.toLowerCase());

    const record = new T.permonst();
    record.$copyFrom(prototype);
    // pmnames dropped: the neutral name only, which pmname() gives for every gender
    record.pmnames.fill(null);
    record.pmnames[NEUTRAL] = cstrFromText(name);
    Object.assign(record, {
        pmidx: index,
        mlevel: spec.level ?? prototype.mlevel, mmove: spec.speed ?? prototype.mmove,
        ac: spec.ac ?? prototype.ac, mr: spec.magic_resistance ?? prototype.mr,
        maligntyp: spec.alignment ?? prototype.maligntyp,
        cwt: spec.weight ?? prototype.cwt, cnutrit: spec.nutrition ?? prototype.cnutrit,
        msound: sound ?? prototype.msound, mcolor: color ?? prototype.mcolor,
    });
    record.geno = (prototype.geno & ~G_GENO) | G_NOGEN;
    if (spec.no_corpse !== undefined) record.geno = spec.no_corpse ? record.geno | G_NOCORPSE : record.geno & ~G_NOCORPSE;
    if (spec.attacks !== undefined) setAttacks(spec, record, refuse);
    if (spec.resistances !== undefined) {
        if (!Array.isArray(spec.resistances) || new Set(spec.resistances).size !== spec.resistances.length) refuse(`${spec.id}: resistances is a list without duplicates`);
        record.mresists = 0;
        for (const resistance of spec.resistances) {
            if (!Object.hasOwn(RESISTANCES, resistance)) refuse(`${spec.id}: resistance '${resistance}' is not one of ${Object.keys(RESISTANCES).join(', ')}`);
            record.mresists |= RESISTANCES[resistance];
        }
    }
    let flags = withFlag(withFlag(record.mflags1, M1.FLY, spec.flying), M1.BREATHLESS, spec.breathless);
    if (diet !== undefined) flags = oru64(andu64(flags, notu64(DIET_FLAGS)), diet);
    record.mflags1 = flags;
    record.difficulty = mstrength(record);
    return { record, like };
}

/** mattk from `attacks`: all six slots, those after the list AT_NONE. */
function setAttacks(spec, record, refuse) {
    if (!Array.isArray(spec.attacks) || spec.attacks.length > record.mattk.length) refuse(`${spec.id}: attacks is a list of at most ${record.mattk.length}`);
    for (const [slot, attack] of record.mattk.entries()) {
        const given = spec.attacks[slot];
        attack.$copyFrom(new T.attack());
        if (!given) continue;
        const type = ATTACK_TYPES[given.type], damage = DAMAGE_TYPES[given.damage ?? 'physical'];
        if (type === undefined || damage === undefined || !Object.hasOwn(ATTACK_TYPES, given.type)) refuse(`${spec.id}: attack ${slot + 1} has an unknown type or damage`);
        for (const field of ['dice', 'sides']) {
            if (!(Number.isInteger(given[field]) && given[field] >= 0 && given[field] <= 100)) refuse(`${spec.id}: attack ${slot + 1}: ${field} is an integer from 0 to 100`);
        }
        Object.assign(attack, { aatyp: type, adtyp: damage, damn: given.dice, damd: given.sides });
    }
}

/**
 * Build every enabled module's types (`loaded`: [{ listing, exports }] in config.jsModules
 * order); a bad `like` or field refuses its module.
 */
export function buildTypes(loaded) {
    resetTypes();
    const takenObjects = new Set(obj_descr.slice(0, NUM_OBJECTS).map((descr) => descr.oc_name)
        .filter((name) => name).map((name) => cstrToText(name).toLowerCase()));
    const takenMonsters = new Set(mons.slice(0, NUMMONS).flatMap(monsterNames).map((name) => name.toLowerCase()));
    const takenArtifacts = new Set(Array.from({ length: NROFARTIFACTS }, (_, i) => cstrToText(artiname(i + 1)).toLowerCase()));
    for (const { table } of TABLES) table.pop();   // the terminators go back after the module types
    try {
        for (const { listing, exports } of loaded) {
            const refuse = (rule) => { throw new ModuleRefused(`'${listing.id}'`, rule); };
            for (const spec of exports.content?.objects ?? []) {
                const { record, descr, like } = buildObject(spec, objects.length, takenObjects, refuse);
                moduleObjects.set(objects.length, { spec, like, module: listing.id });
                objects.push(record);
                obj_descr.push(descr);
            }
            for (const spec of exports.content?.monsters ?? []) {
                const { record, like } = buildMonster(spec, mons.length, takenMonsters, refuse);
                moduleMonsters.set(mons.length, { spec, like, module: listing.id });
                mons.push(record);
                const vitals = new T.mvitals();
                vitals.mvflags = record.geno & G_NOCORPSE;
                svm.mvitals.push(vitals);
            }
            for (const spec of exports.content?.artifacts ?? []) buildArtifact(spec, listing.id, takenArtifacts, refuse);
        }
    } finally {
        for (const { table, count, terminator } of TABLES) {
            table.push(terminator);
            adoptElements(table, count);
        }
        adoptElements(svm.mvitals, NUMMONS);
    }
}

/** The index of the module type `id` names ("quendor:grue"), or undefined. */
export function typeIndex(table, id) {
    for (const [index, { spec }] of table) if (spec.id === id) return index;
    return undefined;
}

/** The name NetHack knows module type `id` by, for des specs and wishes; or undefined. */
export function moduleTypeName(id) {
    for (const table of [moduleObjects, moduleMonsters]) {
        const index = typeIndex(table, id);
        if (index !== undefined) return typeName(table.get(index).spec);
    }
    return undefined;
}

/**
 * The object type an api spec's `id` names: a module type ("quendor:jeweled_egg") or a native
 * object's name, as sp_lev's find_objtype compares it (case ignored); or undefined.
 */
export function objectType(id) {
    if (typeof id !== 'string') return undefined;
    const index = typeIndex(moduleObjects, id);
    if (index !== undefined) return index;
    const wanted = id.toLowerCase();
    for (let otyp = 0; otyp < NUM_OBJECTS; otyp++) {
        const name = obj_descr[objects[otyp].oc_name_idx].oc_name;
        if (name && cstrToText(name).toLowerCase() === wanted) return otyp;
    }
    return undefined;
}
