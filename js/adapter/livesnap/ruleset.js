// js/adapter/livesnap/ruleset.js: the ruleset registry (phase2/state/nethack-5.0.0.json), read at
// run time (decision D28): the wire keys of NetHack's enumerations, by their C values.
//
// An enumeration's entries carry their C value as `cIndex` (an index into a C table, such as
// mons[] or objects[]) or `cValue` (a C constant). An enumeration with neither is semantic only;
// its C values are given where it is used (fields/).
import registry from '../../../phase2/state/nethack-5.0.0.json' with { type: 'json' };
import { moduleArtifacts, moduleMonsters, moduleObjects } from '../extensions/types.js';

export const RULESET = registry.ruleset;   // { name, version, variant }, the manifest's ruleset
export const BITSETS = registry.bitsets;

/**
 * The object and monster types and the artifacts the game's modules add (FIELDS.md 4.1.1,
 * modules.v1): index → { spec, like } (js/adapter/extensions/types.js), at the indexes after
 * NetHack's own that the host gave them when the modules loaded. An added type's key is `mod:`
 * and its content id; it takes the record shape of the type it is `like`.
 */
const ADDED = { object: moduleObjects, monster: moduleMonsters, artifact: moduleArtifacts };
const addedKey = (type) => `mod:${type.spec.id}`;

/**
 * One enumeration both ways: key → C value and C value → key. Its C value is the entries'
 * `cIndex` if they have one, else their `cValue`; `by` picks the other (alignment has both:
 * the role tables' index and u.ualign.type's A_LAWFUL ... A_NONE). The object, monster and
 * artifact enumerations also hold the current game's added types.
 */
class Enumeration {
    constructor(name, entries, by) {
        this.name = name;
        this.entries = entries;
        this.byKey = new Map(entries.map((entry) => [entry.key, entry[by]]));
        this.byValue = new Map(entries.map((entry) => [entry[by], entry.key]));
        this.entryByValue = new Map(entries.map((entry) => [entry[by], entry]));
        this.added = by === 'cIndex' ? ADDED[name] : undefined;
    }

    /** The entry of the added type at C value `value`: its key and C value, and its like type's facts. */
    addedEntry(value) {
        const type = this.added?.get(value);
        return type && { ...this.entryByValue.get(type.like), key: addedKey(type), cIndex: value };
    }

    /** The entries: the registry's, then the added types' in index order. */
    all() {
        return this.added?.size ? [...this.entries, ...[...this.added.keys()].map((value) => this.addedEntry(value))] : this.entries;
    }

    /** The registry entry of C value `value` (its key and facts, such as an object's stateKind). */
    entry(value) {
        const entry = this.entryByValue.get(value) ?? this.addedEntry(value);
        if (entry === undefined) throw new RangeError(`livesnap: no ${this.name} has C value ${value}`);
        return entry;
    }

    keyOf(value) {
        const key = this.byValue.get(value) ?? this.addedEntry(value)?.key;
        if (key === undefined) throw new RangeError(`livesnap: no ${this.name} has C value ${value}`);
        return key;
    }

    valueOf(key) {
        const value = this.byKey.get(key) ?? [...(this.added ?? [])].find(([, type]) => addedKey(type) === key)?.[0];
        if (value === undefined) throw new RangeError(`livesnap: no ${this.name} is called '${key}'`);
        return value;
    }
}

const enumerations = new Map();
const byDefault = new Map();   // by name, with its default `by`: the map's cells ask for one per column

/** The registry's enumeration `name` (enum:<name> in phase2/state/FIELDS.md), by `cIndex` or `cValue`. */
export function enumeration(name, by = undefined) {
    if (by === undefined && byDefault.has(name)) return byDefault.get(name);
    const entries = registry.enums[name];
    if (!entries) throw new RangeError(`livesnap: the ruleset has no enumeration '${name}'`);
    const chosen = by ?? ('cIndex' in entries[0] ? 'cIndex' : 'cValue');
    const id = `${name} ${chosen}`;
    if (!enumerations.has(id)) enumerations.set(id, new Enumeration(name, entries, chosen));
    if (by === undefined) byDefault.set(name, enumerations.get(id));
    return enumerations.get(id);
}

/**
 * The key whose record shape an added type `key` takes (FIELDS.md 4.1.1: its `like` type's), or
 * `key` itself: the schema's unions tell objects apart by their type's key (schema.js).
 */
export function shapeKey(key) {
    if (typeof key !== 'string' || !key.startsWith('mod:')) return key;
    for (const name of ['object', 'monster']) {
        for (const type of ADDED[name].values()) if (addedKey(type) === key) return enumeration(name).keyOf(type.like);
    }
    return key;
}

/** The entries of enumeration `name`, in registry order, then the game's added types. */
export const entriesOf = (name) => enumeration(name).all();
