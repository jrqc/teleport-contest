// js/phase2/undo/state.js: a history point's state (phase2/UNDO.md; method/phase2-design.md a).
//
// The whole engine state is captured, the game's and the engine's alike:
//   - every module's statics and records (js/crt/statics.js) and the exported scalars ($G):
//     the hero, the level, its monsters and objects, the dungeon, the tty windows and screen
//     model, message history, status line cache, options, command queues, display and vision
//     state with the glyph map, the PRNG contexts, and the rest;
//   - the Lua heap (heap-world code: the Lua core and special levels);
//   - storage (other levels' files, bones), as a position in the journal of storage writes.
//
// The engine itself is suspended at a key wait, and at every command boundary it is the same
// wait (parse()'s first read in rhack(), called from the main loop), so the module state is
// the whole difference between two points. (A count typed at the boundary is ended with Esc
// first, game.js; after a prefix such as F the rest of the command is no boundary.)
//
// A capture walks the object graph from the module state and keeps a shallow copy of every
// object it reaches (records, arrays, typed arrays, Maps and Sets); a restore writes the
// copies back into the same objects. So every object, identity and reference is as it was at
// the point: objects made since are no longer reached, and objects let go of since are back.
// An object unchanged since the previous capture shares that capture's copy, and a restore
// leaves alone every object whose copy the live state still shares.
//
// Not walked:
//   - scratch space (LEFT_OUT);
//   - tables that never change after startup (FIXED). With check on, every capture verifies
//     that they did not (tools/undo/fuzz.mjs).
import { $G } from '../../nh/globals.js';
import { staticsList } from '../../crt/statics.js';
import { Ptr, FieldRef, ElemPtr, isLiteral } from '../../crt/mem.js';
import { u8 as luaHeapBytes, heapState as luaHeapState, setHeapState as setLuaHeapState } from '../../crt/heap.js';
import { journal, journalSeek } from '../../crt/fs.js';
import { STALE } from '../../crt/serial.js';

const LEFT_OUT = {
    termcap: /^nomux_out$/,        // scratch: each screen marker is written there afresh
};
// (mons[] is captured: adj_erinys() rewrites the Erinys entry as the hero's alignment abuse
// grows; mons_init[], the copy it starts from, is fixed)
const FIXED = {
    monst: /^mons_init$/, earlyarg: /./, objects: /^(obj_descr|obj_descr_init|obj_init)$/,
    coloratt: /^color_256_definitions$/, options: /^allopt_init$/, botl: /^initblstats$/,
    artifact: /^artilist$/, report: /^url$/,
};

/** A typed array's or DataView's bytes. */
const bytesOf = (view) => new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
function sameBytes(bytes, copy) {
    if (bytes.length !== copy.length) return false;
    for (let i = 0; i < bytes.length; i++) if (bytes[i] !== copy[i]) return false;
    return true;
}
/** Whether a list copy (array values, or [key, value] pairs flattened) still holds the live values. */
function sameList(copy, live) {
    if (copy.length !== live.length) return false;
    for (let i = 0; i < copy.length; i++) if (copy[i] !== live[i]) return false;
    return true;
}
/** A Map's entries as [key0, value0, key1, value1 ...]; a Set's values as [value0, value1 ...]. */
function entries(collection) {
    if (collection instanceof Set) return [...collection];
    const list = [];
    for (const [key, value] of collection) list.push(key, value);
    return list;
}

// ---------- record shapes ----------
// Every instance of a generated record class (one with $fields) has the same own fields, so a
// class's shape is worked out once: its fields, and which of them may hold an object. Fields
// of a scalar kind (numbers, bit-fields) are never walked into. Other objects (plain objects,
// the runtime's FILE and file nodes) take the generic path in walk().
// A record may carry bytes past its end (__tail: struct engr's text, js/crt/alloc.js); they
// are captured as a typed array of their own (engr_txt's pointers lead there too). A union cell (js/crt/ucell.js) keeps its bytes
// and the objects stored in them, and gains $fromSave only when read from a save file.
const UNION_CELL_FIELDS = ['$dv', '$p', '$fromSave'];
const shapes = new Map();   // record class -> its shape, or null for the generic path

function shapeOf(value) {
    const recordClass = value.constructor;
    let shape = shapes.get(recordClass);
    if (shape === undefined) {
        shape = typeof recordClass?.$fields === 'function' ? recordShape(recordClass, value) : null;
        shapes.set(recordClass, shape);
    }
    return shape;
}

/** Whether field `name` of a record class holds only numbers (C scalars and bit-fields). */
function scalarFields(recordClass) {
    const kinds = new Map(recordClass.$fields().map(([name, , kind]) => [name, kind]));
    return (name) => {
        const kind = kinds.get(name);
        return (typeof kind === 'string' && kind !== 'ptr') || kind?.bits !== undefined;
    };
}

function recordShape(recordClass, instance) {
    const isUnionCell = !!recordClass.$cell;
    const fields = isUnionCell ? UNION_CELL_FIELDS : Object.keys(instance).filter((name) => !name.startsWith('__'));
    const isScalar = scalarFields(recordClass);
    const objectFields = fields.filter((name) => !isScalar(name));
    return {
        fields,
        scalarFields: fields.filter(isScalar),
        /** Whether a record's copy still holds its live field values. */
        unchanged(record, copy) {
            for (const name of fields) if (record[name] !== copy[name]) return false;
            return true;
        },
        /** A copy of a record's fields (a union cell's, named: $fromSave may be absent). */
        copy: isUnionCell
            ? (cell) => ({ $dv: cell.$dv, $p: cell.$p, $fromSave: cell.$fromSave })
            : (record) => ({ ...record }),
        /** Visit the objects a record's copy refers to. */
        visitObjects(copy, visit) {
            for (const name of objectFields) if (typeof copy[name] === 'object') visit(copy[name]);
        },
    };
}

// ---------- record tables ----------
// An array of records of one class (the level's rm columns, the display buffer's rows, the
// glyph map, the tty screen rows, mons[]) is most of the state's objects. Such an array is
// kept as one flat list of values: per element, the element itself, then each field, an
// embedded record as itself and then its own fields. The list is compared with the last
// capture's in one loop, and shared while equal. Pointer and array fields are walked as usual.
// Column j of an element is field `fields[j]` of the record in column `owners[j]` of the same
// element (column 0 is the element).
const tables = new Map();   // record class -> its table layout

function tableOf(array) {
    const first = array[0];
    if (first === null || typeof first !== 'object' || first.constructor?.$cell || !shapeOf(first)) return null;
    let table = tables.get(first.constructor);
    if (!table) tables.set(first.constructor, table = recordTable(first));
    return table;
}

function recordTable(first) {
    const kinds = ['record'], owners = [0], fields = [null];
    const addColumns = (record, ownerColumn) => {
        const shape = shapeOf(record);
        const embedded = new Set(record.constructor.$fields().filter(([, , kind]) => kind?.rec).map(([name]) => name));
        for (const name of shape.fields) {
            const column = kinds.length, value = record[name];
            owners.push(ownerColumn);
            fields.push(name);
            if (embedded.has(name) && value !== null && typeof value === 'object' && shapeOf(value)) {
                kinds.push('record');
                addColumns(value, column);
            } else kinds.push(shape.scalarFields.includes(name) ? 'scalar' : 'object');
        }
    };
    addColumns(first, 0);
    const width = kinds.length;
    const objectColumns = kinds.flatMap((kind, column) => (kind === 'object' ? [column] : []));
    const recordClass = first.constructor;
    return {
        width, owners, fields,
        /** The array's flat list, or null if an element is not of the class. */
        read(array) {
            const values = new Array(array.length * width);
            for (let i = 0, start = 0; i < array.length; i++, start += width) {
                const element = array[i];
                if (element === null || typeof element !== 'object' || element.constructor !== recordClass) return null;
                values[start] = element;
                for (let column = 1; column < width; column++) values[start + column] = values[start + owners[column]][fields[column]];
            }
            return values;
        },
        /** Whether flat list `values` still holds the array's live elements and fields. */
        unchanged(array, values) {
            if (array.length * width !== values.length) return false;
            for (let i = 0, start = 0; i < array.length; i++, start += width) {
                if (array[i] !== values[start]) return false;
                for (let column = 1; column < width; column++) {
                    if (values[start + owners[column]][fields[column]] !== values[start + column]) return false;
                }
            }
            return true;
        },
        /** Visit the objects a flat list's pointer and array fields refer to. */
        visitObjects(values, visit) {
            for (let start = 0; start < values.length; start += width) {
                for (const column of objectColumns) if (typeof values[start + column] === 'object') visit(values[start + column]);
            }
        },
        /** Check mode: the records of a flat list. */
        records: (values) => values.filter((value, index) => kinds[index % width] === 'record'),
    };
}

/** A table's capture: its layout and the flat list. */
class TableCopy { constructor(table, values) { this.table = table; this.values = values; } }

/**
 * Put flat list `values` back into `array`. `now` is the array's list as captured just before
 * (same table and length), or null: a value equal there, for the same record, is already in place.
 */
function writeTable(array, { width, owners, fields }, values, now) {
    const length = values.length / width;
    if (array.length !== length) array.length = length;
    for (let i = 0, start = 0; i < length; i++, start += width) {
        if (array[i] !== values[start]) array[i] = values[start];
        for (let column = 1; column < width; column++) {
            const value = values[start + column], record = values[start + owners[column]];
            if (now && now[start + column] === value && now[start + owners[column]] === record) continue;
            if (record[fields[column]] !== value) record[fields[column]] = value;
        }
    }
}

/** Check mode: an instance has exactly its class's fields, and no object in a scalar one. */
function checkShape(record, shape) {
    const own = Object.keys(record).filter((name) => !name.startsWith('__'));
    const extra = own.filter((name) => !shape.fields.includes(name));
    const objects = shape.scalarFields.filter((name) => record[name] !== null && typeof record[name] === 'object');
    if (extra.length || objects.length) {
        throw new Error(`undo: a ${record.constructor.name} has fields its class shape lacks (${extra}) or objects in scalar fields (${objects})`);
    }
}

/**
 * The object graph from `roots`, less the objects in `skip`: a Map of object -> shallow copy,
 * reusing the previous capture's copy of an unchanged object. With `ownedOnly`, only the memory
 * the roots own (records and arrays they embed or hold), not what their pointers lead to.
 */
function walk(roots, skip, previous, ownedOnly = false, check = false) {
    const copies = new Map();
    const pending = [];   // pairs: a copy, and how to find the objects it refers to (a shape, a table, or null for a list)
    const visit = (value) => {
        // callers pass objects and null only; STALE (a pointer read back from a save file, which
        // traps when used) is a value like a number: the restore code never follows it
        if (value === null || value === STALE) return;
        if (value instanceof Ptr) { if (!ownedOnly) visit(value.buf); return; }
        if (value instanceof FieldRef) { if (!ownedOnly) visit(value.obj); return; }
        if (value instanceof ElemPtr) { if (!ownedOnly) visit(value.__arr); return; }
        if (copies.has(value) || skip.has(value)) return;
        const previousCopy = previous && previous.get(value);
        const shape = shapeOf(value);
        if (shape) {
            if (check) checkShape(value, shape);
            const copy = previousCopy && shape.unchanged(value, previousCopy) ? previousCopy : shape.copy(value);
            copies.set(value, copy);
            pending.push(copy, shape);
            if (value.__tail) visit(value.__tail);
            return;
        }
        if (ArrayBuffer.isView(value)) {
            // the Lua heap and string literals: never copied, and skipped from now on
            if (value.buffer === luaHeapBytes.buffer || isLiteral(value)) { skip.add(value); return; }
            const bytes = bytesOf(value);
            copies.set(value, previousCopy && sameBytes(bytes, previousCopy) ? previousCopy : bytes.slice());
            return;
        }
        const table = Array.isArray(value) && value.length ? tableOf(value) : null;
        if (table) {
            let copy = previousCopy instanceof TableCopy && previousCopy.table === table && table.unchanged(value, previousCopy.values) ? previousCopy : null;
            if (!copy) {
                const values = table.read(value);
                if (values) copy = new TableCopy(table, values);
            }
            if (copy) {
                if (check) for (const record of table.records(copy.values)) checkShape(record, shapeOf(record));
                copies.set(value, copy);
                pending.push(copy.values, table);
                return;
            }
            // not all of one class: an ordinary array
        }
        let copy;
        if (Array.isArray(value)) {
            copy = previousCopy && !(previousCopy instanceof TableCopy) && sameList(previousCopy, value) ? previousCopy : value.slice();
        } else if (value instanceof Map || value instanceof Set) {
            const list = entries(value);
            copy = previousCopy && sameList(previousCopy, list) ? previousCopy : list;
        } else {
            // any other object: its own fields
            const names = Object.keys(value);
            let unchanged = !!previousCopy;
            for (let i = 0; unchanged && i < names.length; i++) unchanged = names[i].startsWith('__') || value[names[i]] === previousCopy[names[i]];
            if (unchanged) copy = previousCopy;
            else {
                copy = {};
                for (const name of names) if (!name.startsWith('__')) copy[name] = value[name];
            }
            copies.set(value, copy);
            pending.push(Object.values(copy), null);
            return;
        }
        copies.set(value, copy);
        pending.push(copy, null);
    };
    for (const root of roots) if (typeof root === 'object') visit(root);
    while (pending.length) {
        const layout = pending.pop(), copy = pending.pop();
        if (layout) layout.visitObjects(copy, visit);
        else for (let i = 0; i < copy.length; i++) if (typeof copy[i] === 'object') visit(copy[i]);
    }
    return copies;
}

/** The module state by name: without the LEFT_OUT and FIXED parts, or (only) just those of one. */
function moduleState(only) {
    return staticsList.map(({ module, get }) => {
        const values = get();
        for (const name of Object.keys(values)) {
            const part = LEFT_OUT[module]?.test(name) ? 'left' : FIXED[module]?.test(name) ? 'fixed' : null;
            if (only ? part !== only : part) delete values[name];
        }
        return values;
    });
}

/** One game's state captures (a History owns one). */
export class EngineState {
    constructor({ check = false } = {}) {
        this.check = check;
        this.skip = null;       // every object of the LEFT_OUT and FIXED parts (first capture)
        this.fixed = null;      // FIXED as first captured, for the check
        this.previous = null;   // the last capture's copies
    }

    /** The engine's state (see the top of this file). */
    capture() {
        if (!this.skip) {
            // found once: no path walks into these parts
            const none = new Set();
            this.skip = new Set(walk(moduleState('left').flatMap(Object.values), none, null, true).keys());
            this.fixed = walk(moduleState('fixed').flatMap(Object.values), none, null, true);
            for (const value of this.fixed.keys()) this.skip.add(value);
        } else if (this.check) {
            this.checkFixed();
        }
        const statics = moduleState(null);
        const copies = this.live(statics, this.check);
        this.previous = copies;
        return { copies, statics, luaHeap: luaHeapState(), journal: journal.pos };
    }

    /** Check mode: the tables taken as fixed are as first captured. */
    checkFixed() {
        for (const [value, copy] of walk(moduleState('fixed').flatMap(Object.values), new Set(), this.fixed, true)) {
            const was = this.fixed.get(value);
            if (copy === was) continue;
            const changed = Array.isArray(copy) || ArrayBuffer.isView(copy) ? [] : Object.keys(copy).filter((name) => copy[name] !== was[name]);
            throw new Error(`undo: a table taken as fixed changed (${value.constructor?.name}${changed.map((name) => ` .${name}: ${was[name]} -> ${copy[name]}`).join(',')})`);
        }
    }

    /** The copies a capture of the live state would keep now (statics: moduleState(null)). */
    live(statics, check = false) {
        return walk([...statics.flatMap(Object.values), $G], this.skip, this.previous, false, check);
    }

    /**
     * Put back a capture, before the next key.
     *
     * The live state is captured first: an object whose copy there is the point's own copy
     * (shared while it did not change) is already as it was, and is not touched. Of the others
     * only values that differ are written. So a field the game has not changed is never stored
     * to: a store to a field that V8 tracks as constant deoptimizes the code that relied on it,
     * and made the first undo of a game cost tens of milliseconds.
     */
    restore(point) {
        const now = this.live(moduleState(null));
        for (const [value, copy] of point.copies) {
            const liveCopy = now.get(value);
            if (liveCopy === copy) continue;
            if (copy instanceof TableCopy) {
                const sameLayout = liveCopy instanceof TableCopy && liveCopy.table === copy.table && liveCopy.values.length === copy.values.length;
                writeTable(value, copy.table, copy.values, sameLayout ? liveCopy.values : null);
            } else if (ArrayBuffer.isView(value)) bytesOf(value).set(copy);
            else if (Array.isArray(value)) writeArray(value, copy);
            else if (value instanceof Map) { if (!sameList(copy, entries(value))) refillMap(value, copy); }
            else if (value instanceof Set) { if (!sameList(copy, entries(value))) refillSet(value, copy); }
            else for (const name in copy) if (value[name] !== copy[name]) value[name] = copy[name];
        }
        staticsList.forEach(({ get, set }, i) => {
            const was = point.statics[i];
            if (set && Object.entries(get()).some(([name, value]) => name in was && value !== was[name])) set(was);
        });
        setLuaHeapState(point.luaHeap);
        journalSeek(point.journal);
        this.previous = point.copies;
    }
}

function writeArray(array, copy) {
    if (array.length !== copy.length) array.length = copy.length;
    for (let i = 0; i < copy.length; i++) if (array[i] !== copy[i]) array[i] = copy[i];
}
function refillMap(map, list) {
    map.clear();
    for (let i = 0; i < list.length; i += 2) map.set(list[i], list[i + 1]);
}
function refillSet(set, list) {
    set.clear();
    for (const value of list) set.add(value);
}
