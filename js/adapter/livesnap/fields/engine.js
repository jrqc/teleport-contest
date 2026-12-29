// js/adapter/livesnap/fields/engine.js: the engine state the field tables reach outside its
// global records: C file-scope and function statics, which the transpiled modules register by
// module (js/crt/statics.js; js/adapter/undo uses the same list).
import { staticsList } from '../../../crt/statics.js';
import { custom } from './convert.js';

function registered(module) {
    const entry = staticsList.find((candidate) => candidate.module === module);
    if (!entry) throw new RangeError(`livesnap: no module '${module}' registers statics`);
    return entry;
}

/** The value of static `name` of C file `module` (dungeon for dungeon.c). */
export const staticValue = (module, name) => registered(module).get()[name];

/** Assigns static `name` of `module` (a scalar or pointer; records and arrays change in place). */
export function setStatic(module, name, value) {
    const entry = registered(module);
    entry.set({ ...entry.get(), [name]: value });
}

/** A field that is a module static, converted by `toWire` and `fromWire`. */
export const moduleStatic = (module, name, toWire = (v) => v, fromWire = (v) => v) => custom(
    () => toWire(staticValue(module, name)),
    (engine, wire) => setStatic(module, name, fromWire(wire)));
