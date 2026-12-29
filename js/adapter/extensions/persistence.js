// js/adapter/extensions/persistence.js: a module's saved state, api.state (phase2/extensions/
// API.md, "Persistent State").
//
// Each enabled module has one map from keys to JSON values. It is all of the module that a
// save keeps, and the undo history rolls it back with the rest of the game: the maps are
// registered with the engine's statics (js/crt/statics.js), which every history point
// captures. A stored value is a deep JSON clone that nothing else holds, so it never changes
// in place: get() hands out another clone, and set() replaces the value.
// state outside the engine that undo captures and restores (js/crt/statics.js)
import { statics as undoable } from '../../crt/statics.js';

/** Module id -> Map(key -> JSON value), for the modules of the current game. */
export const moduleStates = new Map();
undoable('extensions/persistence', () => ({ moduleStates }));

/** The deepest level a value may reach: a save's State has 256, and a module's value is at the fifth. */
const DEEPEST_LEVEL = 256;
const VALUE_LEVEL = 5;
const LONGEST_STRING = 1048576;   // code points

/** A new game: no module has state yet. */
export function resetStates() { moduleStates.clear(); }

/** The api.state of module `id` as a save keeps it: its [key, value] pairs. */
export const savedState = (id) => [...(moduleStates.get(id) ?? [])];

/** A restored game: module `id`'s whole api.state is the save's; keys install(api) set and the save lacks are gone. */
export function restoreState(id, entries) { moduleStates.set(id, new Map(entries)); }

/** The TypeError a save cannot hold `value` for, or null; `value` is already a JSON clone. */
function unsaveable(value, level) {
    if (level > DEEPEST_LEVEL) return `nests deeper than a save allows (${DEEPEST_LEVEL} levels)`;
    if (typeof value === 'string') {
        let length = 0;
        for (const _ of value) if (++length > LONGEST_STRING) return `has a string longer than ${LONGEST_STRING} code points`;
        return null;
    }
    if (value === null || typeof value !== 'object') return null;
    for (const [member, inner] of Object.entries(value)) {
        if (member === '__proto__') return 'has a member named __proto__';
        if (member === 'constructor' && inner !== null && typeof inner === 'object' && Object.hasOwn(inner, 'prototype')) {
            return 'has a member constructor whose value has its own prototype';
        }
        const why = unsaveable(inner, level + 1);
        if (why) return why;
    }
    return null;
}

/** The api.state of module `id`: get(key) and set(key, value). */
export function stateApi(id) {
    if (!moduleStates.has(id)) moduleStates.set(id, new Map());
    const map = () => moduleStates.get(id);
    return {
        get(key) {
            const value = map().get(String(key));
            return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
        },
        set(key, value) {
            // JSON's own errors stand: a cycle or a BigInt is a TypeError, a bare function or
            // symbol (no JSON text at all) a SyntaxError
            const clone = value === undefined ? null : JSON.parse(JSON.stringify(value));
            const why = clone === null ? null : unsaveable(clone, VALUE_LEVEL);
            if (why) throw new TypeError(`api.state.set('${key}'): the value ${why}`);
            if (String(key) === '__proto__') throw new TypeError("api.state.set: a key named __proto__ cannot be saved");
            map().set(String(key), clone);
        },
    };
}
