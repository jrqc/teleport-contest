// js/adapter/livesnap/records.js: a wire record read from, or written into, the engine by its
// field table (js/adapter/livesnap/fields/). A table is data: each wire field names
//   'name' or 'a.b'   the engine value at that path, copied as it is (a number, or an array of
//                     numbers for a C array);
//   { ... }           a nested wire record, read from the same engine object;
//   a Field           a named conversion (fields/convert.js): the engine side and the wire side
//                     of the value differ.
// `cx` is the import's or export's context: the entities' ids and references (ids.js).

/** A conversion between an engine value and its wire value. */
export class Field {
    /** read(engine, cx) → wire value; write(engine, wire, cx) puts it into the engine (it may be async). */
    constructor(read, write) {
        this.read = read;
        this.write = write;
    }
}

/** The engine value at `path` (dotted) of `engine`. */
export function get(engine, path) {
    return path.split('.').reduce((value, name) => value[name], engine);
}

/** Puts `value` at `path` of `engine`; a C array (typed array) gets its elements copied. */
export function set(engine, path, value) {
    const names = path.split('.');
    const last = names.pop();
    const owner = names.reduce((object, name) => object[name], engine);
    if (ArrayBuffer.isView(owner[last]) || Array.isArray(owner[last])) owner[last].set ? owner[last].set(value) : value.forEach((v, i) => { owner[last][i] = v; });
    else owner[last] = value;
}

/** The wire record of `engine` by `table`. */
export function toWire(table, engine, cx) {
    const wire = {};
    for (const [name, spec] of Object.entries(table)) {
        if (typeof spec === 'string') {
            const value = get(engine, spec);
            wire[name] = ArrayBuffer.isView(value) ? Array.from(value) : value;
        } else if (spec instanceof Field) {
            const value = spec.read(engine, cx);
            if (value !== undefined) wire[name] = value;    // a Field that has nothing to say omits its field
        } else {
            wire[name] = toWire(spec, engine, cx);
        }
    }
    return wire;
}

/** Writes the wire record `wire` into `engine` by `table` (defaults expanded: every field is there). */
export async function fromWire(table, wire, engine, cx) {
    for (const [name, spec] of Object.entries(table)) {
        if (typeof spec === 'string') set(engine, spec, wire[name]);
        else if (spec instanceof Field) await spec.write(engine, wire[name], cx);
        else await fromWire(spec, wire[name], engine, cx);
    }
}
