// js/phase2/livesnap/ruleset.js: the ruleset registry (phase2/state/nethack-5.0.0.json), read at
// run time (decision D28): the wire keys of NetHack's enumerations, by their C values.
//
// An enumeration's entries carry their C value as `cIndex` (an index into a C table, such as
// mons[] or objects[]) or `cValue` (a C constant). An enumeration with neither is semantic only;
// its C values are given where it is used (fields/).
import registry from '../../../phase2/state/nethack-5.0.0.json' with { type: 'json' };

export const RULESET = registry.ruleset;   // { name, version, variant }, the manifest's ruleset
export const BITSETS = registry.bitsets;

/**
 * One enumeration both ways: key → C value and C value → key. Its C value is the entries'
 * `cIndex` if they have one, else their `cValue`; `by` picks the other (alignment has both:
 * the role tables' index and u.ualign.type's A_LAWFUL ... A_NONE).
 */
class Enumeration {
    constructor(name, entries, by) {
        this.name = name;
        this.entries = entries;
        this.byKey = new Map(entries.map((entry) => [entry.key, entry[by]]));
        this.byValue = new Map(entries.map((entry) => [entry[by], entry.key]));
        this.entryByValue = new Map(entries.map((entry) => [entry[by], entry]));
    }

    /** The registry entry of C value `value` (its key and facts, such as an object's stateKind). */
    entry(value) {
        const entry = this.entryByValue.get(value);
        if (entry === undefined) throw new RangeError(`livesnap: no ${this.name} has C value ${value}`);
        return entry;
    }

    keyOf(value) {
        const key = this.byValue.get(value);
        if (key === undefined) throw new RangeError(`livesnap: no ${this.name} has C value ${value}`);
        return key;
    }

    valueOf(key) {
        const value = this.byKey.get(key);
        if (value === undefined) throw new RangeError(`livesnap: no ${this.name} is called '${key}'`);
        return value;
    }
}

const enumerations = new Map();

/** The registry's enumeration `name` (enum:<name> in phase2/state/FIELDS.md), by `cIndex` or `cValue`. */
export function enumeration(name, by = undefined) {
    const entries = registry.enums[name];
    if (!entries) throw new RangeError(`livesnap: the ruleset has no enumeration '${name}'`);
    by ??= 'cIndex' in entries[0] ? 'cIndex' : 'cValue';
    const id = `${name} ${by}`;
    if (!enumerations.has(id)) enumerations.set(id, new Enumeration(name, entries, by));
    return enumerations.get(id);
}

/** The entries of enumeration `name`, in registry order. */
export const entriesOf = (name) => registry.enums[name];
