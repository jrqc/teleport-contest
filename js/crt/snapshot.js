// js/crt/snapshot.js: copies of the engine's object graph, and writing them back. Hand-written
// runtime; the undo history (js/adapter/undo/state.js) decides what to copy, this file how.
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
// Every instance of a generated record class (one with $fields) has the same own fields, in
// its constructor's order, so a class's shape is worked out once: its fields, and which of
// them may hold an object. A record's copy is the list of its values in that order
// (Object.values(): reading them by a name that varies is a lookup V8 cannot specialize).
// Fields of a scalar kind (numbers, bit-fields) are never walked into. Other objects (plain
// objects, the runtime's FILE and file nodes) are copied by their own fields.
// A record may carry bytes past its end (__tail: struct engr's text, js/crt/alloc.js, added
// after its fields); they are copied as a typed array of their own (engr_txt's pointers lead
// there too). A union cell (js/crt/ucell.js) keeps its bytes and the objects stored in them,
// and gains $fromSave only when read from a save file: its values are read by name.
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
    const objectIndices = fields.flatMap((name, index) => (isScalar(name) ? [] : [index]));
    const count = fields.length;
    return {
        fields,
        scalarFields: fields.filter(isScalar),
        /** A copy of a record's values, in field order. */
        copy: isUnionCell ? (cell) => [cell.$dv, cell.$p, cell.$fromSave] : (record) => Object.values(record),
        /** Whether a record's copy still holds its live values. */
        unchanged: isUnionCell
            ? (cell, copy) => cell.$dv === copy[0] && cell.$p === copy[1] && cell.$fromSave === copy[2]
            : (record, copy) => {
                const values = Object.values(record);
                for (let i = 0; i < count; i++) if (values[i] !== copy[i]) return false;
                return true;
            },
        /** Put a copy's values back into its record, storing only those that differ. */
        write(record, copy) {
            for (let i = 0; i < count; i++) if (record[fields[i]] !== copy[i]) record[fields[i]] = copy[i];
        },
        /** Visit the objects a record's copy refers to. */
        visitObjects(copy, visit) {
            for (const index of objectIndices) if (typeof copy[index] === 'object') visit(copy[index]);
        },
    };
}

/**
 * Check mode: an instance has exactly its class's fields, in its class's order (a union cell:
 * some of them), and no object in a scalar one.
 */
function checkShape(record, shape) {
    const own = Object.keys(record).filter((name) => !name.startsWith('__'));
    const fieldsAsClass = record.constructor.$cell ? own.every((name) => shape.fields.includes(name)) : own.join() === shape.fields.join();
    const objects = shape.scalarFields.filter((name) => record[name] !== null && typeof record[name] === 'object');
    if (!fieldsAsClass || objects.length) {
        throw new Error(`snapshot: a ${record.constructor.name} has fields (${own}) other than its class shape's (${shape.fields}), or objects in scalar fields (${objects})`);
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
//
// An element's field columns are written by columns(record, values, start) and compared by
// sameColumns(record, values, start). The classes whose arrays hold most of a capture's values
// have both generated (transpiler/annotations.jsonc undoColumns: $columns, $sameColumns): plain
// functions that name each field, which V8 compiles to loads at fixed places. For the others
// they are built here (genericColumns) and read a record's values with Object.values(), in
// constructor order, not by name: a read by a name that varies is a lookup V8 cannot
// specialize, and took twice as long. In check mode the generated ones must read what these do.
const COLUMN = Object.freeze({ RECORD: 'record', SCALAR: 'scalar', OBJECT: 'object' });
const tables = new Map();   // record class -> its table layout

function tableOf(array) {
    const first = array[0];
    if (first === null || typeof first !== 'object' || first.constructor?.$cell || !shapeOf(first)) return null;
    let table = tables.get(first.constructor);
    if (!table) tables.set(first.constructor, table = recordTable(first));
    return table;
}

/** The columns of a first element: their kinds and where each field lives. */
function tableLayout(first) {
    const columnKind = [COLUMN.RECORD], columnOwner = [0], columnField = [null];
    // for genericColumns: column c is value columnIndex[c] of record slot columnSlot[c]; slot 0
    // is the element, and each embedded record is a slot, value slotIndex[s] of slot slotOwner[s]
    const columnSlot = [0], columnIndex = [0], slotOwner = [0], slotIndex = [0];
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
    return { width: columnKind.length, columnKind, columnOwner, columnField, columnSlot, columnIndex, slotOwner, slotIndex };
}

/** columns() and sameColumns() for any record class; each returns false for a record lacking some of its class's fields. */
function genericColumns({ width, columnSlot, columnIndex, slotOwner, slotIndex }) {
    const slots = slotOwner.length, valueCounts = slotOwner.map(() => 0), slotValues = new Array(slots);
    columnSlot.forEach((slot, column) => { if (column) valueCounts[slot] = Math.max(valueCounts[slot], columnIndex[column] + 1); });
    const readSlots = (record) => {
        slotValues[0] = Object.values(record);
        for (let slot = 1; slot < slots; slot++) slotValues[slot] = Object.values(slotValues[slotOwner[slot]][slotIndex[slot]]);
        for (let slot = 0; slot < slots; slot++) if (slotValues[slot].length < valueCounts[slot]) return false;
        return true;
    };
    return {
        columns(record, values, start) {
            if (!readSlots(record)) return false;
            for (let column = 1; column < width; column++) values[start + column - 1] = slotValues[columnSlot[column]][columnIndex[column]];
            return true;
        },
        sameColumns(record, values, start) {
            if (!readSlots(record)) return false;
            for (let column = 1; column < width; column++) if (slotValues[columnSlot[column]][columnIndex[column]] !== values[start + column - 1]) return false;
            return true;
        },
    };
}

function recordTable(first) {
    const layout = tableLayout(first);
    const { width, columnKind, columnOwner, columnField } = layout;
    const recordClass = first.constructor;
    const generic = genericColumns(layout);
    const { columns, sameColumns } = recordClass.$columns ? { columns: recordClass.$columns, sameColumns: recordClass.$sameColumns } : generic;
    const objectColumns = columnKind.flatMap((kind, column) => (kind === COLUMN.OBJECT ? [column] : []));
    return {
        width, columnOwner, columnField,
        /** The array's flat list, or null if an element is not of the class or lacks some of its fields. */
        read(array) {
            const values = new Array(array.length * width);
            for (let i = 0, start = 0; i < array.length; i++, start += width) {
                const element = array[i];
                if (element === null || typeof element !== 'object' || element.constructor !== recordClass) return null;
                values[start] = element;
                if (columns(element, values, start + 1) === false) return null;
            }
            return values;
        },
        /** Whether flat list `values` still holds the array's live elements and fields. */
        unchanged(array, values) {
            if (array.length * width !== values.length) return false;
            for (let i = 0, start = 0; i < array.length; i++, start += width) {
                if (array[i] !== values[start] || !sameColumns(array[i], values, start + 1)) return false;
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
        /** Check mode: the generated columns of each element are the generic ones. */
        checkColumns(values) {
            if (!recordClass.$columns) return;
            const expected = new Array(width - 1);
            for (let start = 0; start < values.length; start += width) {
                if (!generic.columns(values[start], expected, 0)) throw new Error(`snapshot: a ${recordClass.name} lacks some of its class's fields`);
                if (!sameColumns(values[start], expected, 0) || !generic.sameColumns(values[start], values, start + 1)) {
                    throw new Error(`snapshot: ${recordClass.name}.$columns does not read the fields in the runtime's column order`);
                }
            }
        },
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
        if (this.check) {
            for (const record of table.records(copy.values)) checkShape(record, shapeOf(record));
            table.checkColumns(copy.values);
        }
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
    else if (shapeOf(object)) shapeOf(object).write(object, copy);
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
