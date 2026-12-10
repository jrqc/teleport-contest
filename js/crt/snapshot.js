// js/crt/snapshot.js: copies of the engine's object graph, and writing them back. Hand-written
// runtime; the undo history (js/phase2/undo/state.js) decides what to copy, this file how.
//
// copyGraph() keeps a shallow copy of every object reached from its roots: records, arrays,
// typed arrays, Maps, Sets and other objects. writeBack() puts a copy back into the same
// object. So every value, identity and reference is as it was: objects made since are no
// longer reached, and objects let go of since are back. A copy of an object unchanged since a
// previous copy is that copy itself, so a copy of a mostly unchanged graph costs little, and
// writing back leaves alone every object whose copy the live state still shares.
import { Ptr, FieldRef, ElemPtr, isLiteral } from './mem.js';
import { u8 as luaHeapBytes } from './heap.js';
import { STALE } from './serial.js';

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
/** An object's own fields, but the runtime's bookkeeping (names starting __). */
function ownFields(object) {
    const copy = {};
    for (const name of Object.keys(object)) if (!name.startsWith('__')) copy[name] = object[name];
    return copy;
}
function sameOwnFields(object, copy) {
    for (const name of Object.keys(object)) if (!name.startsWith('__') && object[name] !== copy[name]) return false;
    return true;
}

// ---------- record shapes ----------
// Every instance of a generated record class (one with $fields) has the same own fields, so a
// class's shape is worked out once: its fields, and which of them may hold an object. Fields
// of a scalar kind (numbers, bit-fields) are never walked into. Other objects (plain objects,
// the runtime's FILE and file nodes) are copied by their own fields.
// A record may carry bytes past its end (__tail: struct engr's text, js/crt/alloc.js); they
// are copied as a typed array of their own (engr_txt's pointers lead there too). A union cell
// (js/crt/ucell.js) keeps its bytes and the objects stored in them, and gains $fromSave only
// when read from a save file.
const UNION_CELL_FIELDS = ['$dv', '$p', '$fromSave'];
const shapes = new Map();   // record class -> its shape, or null for an object of no record class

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

/** Check mode: an instance has exactly its class's fields, and no object in a scalar one. */
function checkShape(record, shape) {
    const own = Object.keys(record).filter((name) => !name.startsWith('__'));
    const extra = own.filter((name) => !shape.fields.includes(name));
    const objects = shape.scalarFields.filter((name) => record[name] !== null && typeof record[name] === 'object');
    if (extra.length || objects.length) {
        throw new Error(`snapshot: a ${record.constructor.name} has fields its class shape lacks (${extra}) or objects in scalar fields (${objects})`);
    }
}

// ---------- record tables ----------
// An array of records of one class (the level's rm columns, the display buffer's rows, the
// glyph map, the tty screen rows, mons[]) is most of the engine's objects. Such an array is
// copied as one flat list of values, `width` columns per element: the element itself, then
// each of its fields; a field holding an embedded record is a column of its own, followed by
// that record's fields. Column c of an element is field columnField[c] of the record in column
// columnOwner[c] of the same element (column 0 is the element). The list is compared with the
// previous copy's in one loop, and shared while equal. Pointer and array fields are walked as usual.
// The loops read a record's fields with Object.values() (fields in their constructor's order),
// not by name: a read by a name that varies is a lookup V8 cannot specialize, and took twice as
// long. So column c is also value columnIndex[c] of record slot columnSlot[c]: slot 0 is the
// element, and each embedded record is a slot, value slotIndex[s] of slot slotOwner[s].
const COLUMN = Object.freeze({ RECORD: 'record', SCALAR: 'scalar', OBJECT: 'object' });
const tables = new Map();   // record class -> its table layout

function tableOf(array) {
    const first = array[0];
    if (first === null || typeof first !== 'object' || first.constructor?.$cell || !shapeOf(first)) return null;
    let table = tables.get(first.constructor);
    if (!table) tables.set(first.constructor, table = recordTable(first));
    return table;
}

function recordTable(first) {
    const columnKind = [COLUMN.RECORD], columnOwner = [0], columnField = [null], columnSlot = [0], columnIndex = [0];
    const slotOwner = [0], slotIndex = [0];
    const addColumns = (record, ownerColumn, slot) => {
        const shape = shapeOf(record);
        const embedded = new Set(record.constructor.$fields().filter(([, , kind]) => kind?.rec).map(([name]) => name));
        const order = Object.keys(record);
        for (const name of shape.fields) {
            const column = columnKind.length, value = record[name];
            columnOwner.push(ownerColumn);
            columnField.push(name);
            columnSlot.push(slot);
            columnIndex.push(order.indexOf(name));
            if (embedded.has(name) && value !== null && typeof value === 'object' && shapeOf(value)) {
                columnKind.push(COLUMN.RECORD);
                slotOwner.push(slot);
                slotIndex.push(order.indexOf(name));
                addColumns(value, column, slotOwner.length - 1);
            } else columnKind.push(shape.scalarFields.includes(name) ? COLUMN.SCALAR : COLUMN.OBJECT);
        }
    };
    addColumns(first, 0, 0);
    const width = columnKind.length, slots = slotOwner.length;
    const valueCounts = slotOwner.map(() => 0);
    columnSlot.forEach((slot, column) => { if (column) valueCounts[slot] = Math.max(valueCounts[slot], columnIndex[column] + 1); });
    const objectColumns = columnKind.flatMap((kind, column) => (kind === COLUMN.OBJECT ? [column] : []));
    const recordClass = first.constructor;
    /** The values of an element's record slots, into `slotValues`; false if a record lacks some of its class's fields. */
    const readSlots = (element, slotValues) => {
        slotValues[0] = Object.values(element);
        for (let slot = 1; slot < slots; slot++) slotValues[slot] = Object.values(slotValues[slotOwner[slot]][slotIndex[slot]]);
        for (let slot = 0; slot < slots; slot++) if (slotValues[slot].length < valueCounts[slot]) return false;
        return true;
    };
    return {
        width, columnOwner, columnField,
        /** The array's flat list, or null if an element is not of the class. */
        read(array) {
            const values = new Array(array.length * width), slotValues = new Array(slots);
            for (let i = 0, start = 0; i < array.length; i++, start += width) {
                const element = array[i];
                if (element === null || typeof element !== 'object' || element.constructor !== recordClass || !readSlots(element, slotValues)) return null;
                values[start] = element;
                for (let column = 1; column < width; column++) values[start + column] = slotValues[columnSlot[column]][columnIndex[column]];
            }
            return values;
        },
        /** Whether flat list `values` still holds the array's live elements and fields. */
        unchanged(array, values) {
            if (array.length * width !== values.length) return false;
            const slotValues = new Array(slots);
            for (let i = 0, start = 0; i < array.length; i++, start += width) {
                if (array[i] !== values[start] || !readSlots(array[i], slotValues)) return false;
                for (let column = 1; column < width; column++) {
                    if (slotValues[columnSlot[column]][columnIndex[column]] !== values[start + column]) return false;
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
        /** Check mode: the records of a flat list (an element's column is its index modulo the width). */
        records: (values) => values.filter((value, index) => columnKind[index % width] === COLUMN.RECORD),
    };
}

/** A table's copy: its layout and the flat list. */
class TableCopy { constructor(table, values) { this.table = table; this.values = values; } }

/**
 * Put flat list `values` back into `array`. `now` is the array's list as copied just before
 * (same table and length), or null: a value equal there, for the same record, is already in place.
 */
function writeTable(array, { width, columnOwner, columnField }, values, now) {
    const length = values.length / width;
    if (array.length !== length) array.length = length;
    for (let i = 0, start = 0; i < length; i++, start += width) {
        if (array[i] !== values[start]) array[i] = values[start];
        for (let column = 1; column < width; column++) {
            const value = values[start + column], record = values[start + columnOwner[column]];
            if (now && now[start + column] === value && now[start + columnOwner[column]] === record) continue;
            if (record[columnField[column]] !== value) record[columnField[column]] = value;
        }
    }
}

// ---------- copying ----------

/**
 * A copy of the object graph from `roots`, less the objects in `skip`: a Map of object -> its
 * shallow copy, reusing `previous`'s copy (a Map like this one, or null) of an object that has
 * not changed. With `ownedOnly`, only the memory the roots own (the records and arrays they
 * embed or hold), not what their pointers lead to. With `check`, every record is checked to
 * have exactly its class's fields. The Lua heap's bytes and string literals are never copied;
 * they are added to `skip`.
 */
export function copyGraph(roots, { skip, previous = null, ownedOnly = false, check = false }) {
    const graph = new GraphCopy(skip, previous, ownedOnly, check);
    for (const root of roots) if (typeof root === 'object') graph.visit(root);
    graph.visitPending();
    return graph.copies;
}

/** One copyGraph(): the copies made so far, and the copies whose objects are still to visit. */
class GraphCopy {
    constructor(skip, previous, ownedOnly, check) {
        this.skip = skip;
        this.previous = previous;
        this.ownedOnly = ownedOnly;
        this.check = check;
        this.copies = new Map();
        // copies whose objects are still to visit, each followed by how to find them: a record
        // shape, a table, or null for a list of values
        this.toVisit = [];
        this.visit = this.visit.bind(this);   // handed to the shapes' and tables' visitObjects
    }

    visit(value) {
        // STALE (a pointer read back from a save file, which traps when used) is a value like a
        // number: writing back never follows it
        if (value === null || value === STALE) return;
        if (value instanceof Ptr) { if (!this.ownedOnly) this.visit(value.buf); return; }
        if (value instanceof FieldRef) { if (!this.ownedOnly) this.visit(value.obj); return; }
        if (value instanceof ElemPtr) { if (!this.ownedOnly) this.visit(value.__arr); return; }
        if (this.copies.has(value) || this.skip.has(value)) return;
        const previousCopy = this.previous?.get(value);
        const shape = shapeOf(value);
        if (shape) this.copyRecord(value, shape, previousCopy);
        else if (ArrayBuffer.isView(value)) this.copyBytes(value, previousCopy);
        else if (!(Array.isArray(value) && value.length && this.copyTable(value, previousCopy))) this.copyList(value, previousCopy);
    }

    visitPending() {
        const { toVisit, visit } = this;
        while (toVisit.length) {
            const layout = toVisit.pop(), contents = toVisit.pop();
            if (layout) layout.visitObjects(contents, visit);
            else for (let i = 0; i < contents.length; i++) if (typeof contents[i] === 'object') visit(contents[i]);
        }
    }

    keep(object, copy, contents, layout) {
        this.copies.set(object, copy);
        this.toVisit.push(contents, layout);
    }

    copyRecord(record, shape, previousCopy) {
        if (this.check) checkShape(record, shape);
        const copy = previousCopy && shape.unchanged(record, previousCopy) ? previousCopy : shape.copy(record);
        this.keep(record, copy, copy, shape);
        if (record.__tail) this.visit(record.__tail);
    }

    copyBytes(view, previousCopy) {
        if (view.buffer === luaHeapBytes.buffer || isLiteral(view)) { this.skip.add(view); return; }
        const bytes = bytesOf(view);
        this.copies.set(view, previousCopy && sameBytes(bytes, previousCopy) ? previousCopy : bytes.slice());
    }

    /** An array of records of one class as a table; false for any other array. */
    copyTable(array, previousCopy) {
        const table = tableOf(array);
        if (!table) return false;
        let copy = previousCopy instanceof TableCopy && previousCopy.table === table && table.unchanged(array, previousCopy.values) ? previousCopy : null;
        if (!copy) {
            const values = table.read(array);
            if (!values) return false;
            copy = new TableCopy(table, values);
        }
        if (this.check) for (const record of table.records(copy.values)) checkShape(record, shapeOf(record));
        this.keep(array, copy, copy.values, table);
        return true;
    }

    copyList(value, previousCopy) {
        if (Array.isArray(value)) {
            const copy = previousCopy && !(previousCopy instanceof TableCopy) && sameList(previousCopy, value) ? previousCopy : value.slice();
            this.keep(value, copy, copy, null);
        } else if (value instanceof Map || value instanceof Set) {
            const list = entries(value);
            const copy = previousCopy && sameList(previousCopy, list) ? previousCopy : list;
            this.keep(value, copy, copy, null);
        } else {
            const copy = previousCopy && sameOwnFields(value, previousCopy) ? previousCopy : ownFields(value);
            this.keep(value, copy, Object.values(copy), null);
        }
    }
}

// ---------- writing back ----------

/**
 * Put `copy` (copyGraph's of `object`) back into `object`. `liveCopy` is the object's copy in
 * a copyGraph() of the live state made just before (with the same `previous`): when it is the
 * same copy, shared because the object has not changed, the object is already as it was and
 * is not touched. Of the others only the values that differ are written, so a field the game
 * has not changed is never stored to: a store to a field that V8 tracks as constant
 * deoptimizes the code that relied on it, and made the first undo of a game cost tens of
 * milliseconds.
 */
export function writeBack(object, copy, liveCopy) {
    if (liveCopy === copy) return;
    if (copy instanceof TableCopy) {
        const sameLayout = liveCopy instanceof TableCopy && liveCopy.table === copy.table && liveCopy.values.length === copy.values.length;
        writeTable(object, copy.table, copy.values, sameLayout ? liveCopy.values : null);
    } else if (ArrayBuffer.isView(object)) bytesOf(object).set(copy);
    else if (Array.isArray(object)) writeArray(object, copy);
    else if (object instanceof Map) { if (!sameList(copy, entries(object))) refillMap(object, copy); }
    else if (object instanceof Set) { if (!sameList(copy, entries(object))) refillSet(object, copy); }
    else for (const name in copy) if (object[name] !== copy[name]) object[name] = copy[name];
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
