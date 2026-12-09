// js/phase2/livesnap/fields/convert.js: the named conversions of the field tables
// (records.js Field): how an engine value and its wire value (phase2/state/FIELDS.md section 1,
// "Field descriptor conventions") differ. Each takes the engine path(s) it converts.
import { enumeration } from '../ruleset.js';
import { Field, get, set } from '../records.js';
import { Ptr, cstrToText } from '../../../crt/mem.js';
import { asRec } from '../../../crt/alloc.js';
import { alloc } from '../../../nh/alloc.js';

/** int64: a C long as a canonical decimal string. */
export const int64 = (path) => new Field(
    (engine) => String(get(engine, path)),
    (engine, wire) => set(engine, path, Number(wire)));

/** bool: a C boolean (0 or 1, a bit-field) as true or false. */
export const bool = (path) => new Field(
    (engine) => !!get(engine, path),
    (engine, wire) => set(engine, path, wire ? 1 : 0));

/** A C string (a char array) as text (UTF-8). */
export const text = (path) => new Field(
    (engine) => cstrToText(new Ptr(get(engine, path), 0)),
    (engine, wire) => {
        const array = get(engine, path);
        array.fill(0);
        array.set(new TextEncoder().encode(wire).subarray(0, array.length - 1));
    });

/** A char as a one-character string, the empty string for 0. */
export const character = (path) => new Field(
    (engine) => (get(engine, path) ? String.fromCharCode(get(engine, path) & 0xff) : ''),
    (engine, wire) => set(engine, path, wire ? wire.charCodeAt(0) : 0));

/** coord: two C fields as [x, y]. */
export const coord = (x, y) => new Field(
    (engine) => [get(engine, x), get(engine, y)],
    (engine, [wireX, wireY]) => { set(engine, x, wireX); set(engine, y, wireY); });

/** enum:<name>: a C value as its ruleset key (`by`: 'cValue' where the enumeration has both kinds). */
export const key = (name, path, by = undefined) => new Field(
    (engine) => enumeration(name, by).keyOf(get(engine, path)),
    (engine, wire) => set(engine, path, enumeration(name, by).valueOf(wire)));

/** A nullable enum:<name>: the C value `none` (such as NON_PM) is null. */
export const keyOrNull = (name, path, none) => new Field(
    (engine) => (get(engine, path) === none ? null : enumeration(name).keyOf(get(engine, path))),
    (engine, wire) => set(engine, path, wire === null ? none : enumeration(name).valueOf(wire)));

/** An entity id kept as a number (an o_id or m_id, 0 for none): `<kind>:<id>` or null. */
export const historicalId = (kind, path) => new Field(
    (engine) => (get(engine, path) ? `${kind}:${get(engine, path)}` : null),
    (engine, wire) => set(engine, path, wire === null ? 0 : Number(wire.slice(kind.length + 1))));

/** A semantic enumeration whose C values the table gives: `values` maps each wire key to its C value. */
export const named = (values, path) => {
    const keys = new Map(Object.entries(values).map(([wireKey, value]) => [value, wireKey]));
    return new Field(
        (engine) => {
            const wireKey = keys.get(get(engine, path));
            if (wireKey === undefined) throw new RangeError(`livesnap: ${path} has no wire key for ${get(engine, path)}`);
            return wireKey;
        },
        (engine, wire) => {
            if (!(wire in values)) throw new RangeError(`livesnap: '${wire}' is not a value of ${path}`);
            set(engine, path, values[wire]);
        });
};

/** A wire record of the engine object at `path` (a C struct member or pointer), by its own table. */
export const within = (path, table) => new Field(
    (engine, cx) => cx.toWire(table, get(engine, path)),
    (engine, wire, cx) => cx.fromWire(table, wire, get(engine, path)));

/** Each element of the C array at `path` as one wire record by `table`. */
export const eachOf = (path, table) => new Field(
    (engine, cx) => Array.from(get(engine, path), (element) => cx.toWire(table, element)),
    async (engine, wire, cx) => {
        const elements = get(engine, path);
        for (let i = 0; i < wire.length; i++) await cx.fromWire(table, wire[i], elements[i]);
    });

/** A wire map keyed by enum:<name>: element i of the C array at `path` is the entry of the key with C value i. */
export const keyedBy = (name, path, table) => new Field(
    (engine, cx) => Object.fromEntries(Array.from(get(engine, path), (element, i) => [i, element])
        .filter(([i]) => enumeration(name).byValue.has(i))
        .map(([i, element]) => [enumeration(name).keyOf(i), cx.toWire(table, element)])),
    async (engine, wire, cx) => {
        const elements = get(engine, path);
        for (const [wireKey, value] of Object.entries(wire)) await cx.fromWire(table, value, elements[enumeration(name).valueOf(wireKey)]);
    });

/** A constant on the wire (a format or a version), nothing in the engine. */
export const constant = (value) => new Field(() => value, () => {});

/** An extensions record: the export writes an empty one, and the import refuses a record with any (import.js refuseExtensions()). */
export const noExtensions = new Field(() => ({}), () => {});

/** A field the engine has no counterpart for: written as `value`, read and checked to be it. */
export const always = (value) => new Field(() => value, (engine, wire) => {
    if (JSON.stringify(wire) !== JSON.stringify(value)) throw new RangeError(`livesnap: expected ${JSON.stringify(value)}, found ${JSON.stringify(wire)}`);
});

/** The wire records, by `table`, of a C chain linked by `next` from `first`, in chain order. */
export function chainRecords(first, table, cx) {
    const records = [];
    for (let record = first; record; record = record.next) records.push(cx.toWire(table, record));
    return records;
}

/** New C records of struct `Type` from the wire records `wires` (by `table`), linked by `next` in their order; the first. */
export async function newChain(Type, table, wires, cx) {
    const records = [];
    for (const wire of wires) {
        const record = asRec(await alloc(Type.$size), Type, Type.$size);
        await cx.fromWire(table, wire, record);
        records.push(record);
    }
    records.forEach((record, i) => { record.next = records[i + 1] ?? null; });
    return records[0] ?? null;
}

/** A C chain (struct `Type`, linked by `next`) at `path`, as an array of wire records by `table`. */
export const chainOf = (path, Type, table) => new Field(
    (engine, cx) => chainRecords(get(engine, path), table, cx),
    async (engine, wire, cx) => set(engine, path, await newChain(Type, table, wire, cx)));

/** A conversion of its own, given by its two directions. */
export const custom = (read, write) => new Field(read, write);
