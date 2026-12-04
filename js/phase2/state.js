// js/phase2/state.js: a history point's state (phase2/UNDO.md; method/phase2-design.md a).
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
import { $G } from '../nh/globals.js';
import { staticsList } from '../crt/statics.js';
import { Ptr, FieldRef, ElemPtr, isLiteral } from '../crt/mem.js';
import { u8 as heapBytes, heapState, setHeapState } from '../crt/heap.js';
import { journal, journalSeek } from '../crt/fs.js';
import { STALE } from '../crt/serial.js';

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

const bytesOf = (v) => new Uint8Array(v.buffer, v.byteOffset, v.byteLength);   // typed arrays and DataViews
function sameBytes(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}
/** Whether copy c (an array of values, or of [key, value] pairs) still describes the live values. */
function sameList(c, live) {
    if (c.length !== live.length) return false;
    for (let i = 0; i < c.length; i++) if (c[i] !== live[i]) return false;
    return true;
}
/** A Map's entries as [k0, v0, k1, v1 ...]; a Set's as [v0, v1 ...]. */
function entries(m) {
    if (m instanceof Set) return [...m];
    const out = [];
    for (const [k, x] of m) out.push(k, x);
    return out;
}

// ---------- record shapes ----------
// Every instance of a generated record class (one with $fields) has the same own fields, so
// its copy, its comparison and the fields that may hold objects are compiled once per class
// into functions over constant property names: V8 runs those far faster than a loop over
// computed names. Fields of a scalar kind (numbers, bit-fields) are never walked into.
// Other objects (plain objects, the runtime's FILE and file nodes) take the generic path.
// A union cell (js/crt/ucell.js) keeps its bytes and the objects stored in them.
const CELL_KEYS = ['$dv', '$p', '$fromSave'];
const shapes = new Map();   // class -> its compiled shape, or null for the generic path
function shapeOf(v) {
    const C = v.constructor;
    let sh = shapes.get(C);
    if (sh === undefined) {
        sh = typeof C?.$fields === 'function' ? compileShape(C, C.$cell ? CELL_KEYS : Object.keys(v).filter((k) => !k.startsWith('__'))) : null;
        shapes.set(C, sh);
    }
    return sh;
}
function compileShape(C, keys) {
    const kinds = new Map(C.$fields().map(([name, , kind]) => [name, kind]));
    const scalar = (k) => { const kd = kinds.get(k); return (typeof kd === 'string' && kd !== 'ptr') || (kd !== undefined && kd.bits !== undefined); };
    const q = (k) => JSON.stringify(k);
    return {
        keys,
        scalars: keys.filter(scalar),
        same: new Function('v', 'c', `return ${keys.map((k) => `v[${q(k)}] === c[${q(k)}]`).join(' && ') || 'true'};`),
        copy: new Function('v', `return { ${keys.map((k) => `${q(k)}: v[${q(k)}]`).join(', ')} };`),
        kids: new Function('c', 'visit', keys.filter((k) => !scalar(k)).map((k) => `if (typeof c[${q(k)}] === 'object') visit(c[${q(k)}]);`).join('\n')),
    };
}
// ---------- record tables ----------
// An array of records of one class (the level's rm columns, the display buffer's rows, the
// glyph map, the tty screen rows, mons[]) is most of the state's objects. Such an array is
// kept as one flat list: per element, the element itself, then each field, an embedded record
// as itself and then its own fields. The list is compared with the last capture's in one
// compiled loop, and shared while equal. Pointer and array fields are walked as usual.
// A restore writes a list back column by column (writeFlat): column j of an element is field
// key[j] of the record in column owner[j] of the same element.
const tables = new Map();   // class -> its compiled table functions
function tableOf(a) {
    const e = a[0];
    if (e === null || typeof e !== 'object' || e.constructor?.$cell) return null;
    const sh = shapeOf(e);
    if (!sh) return null;
    let tb = tables.get(e.constructor);
    if (!tb) tables.set(e.constructor, tb = compileTable(e));
    return tb;
}
function compileTable(e0) {
    // the columns, from a first element: 'self' | 'scalar' | 'kid', and where each one lives
    const cols = [], owner = [0], key = [null], lines = { read: [], same: [] };
    let r = 0;
    const add = (obj, ref, at) => {
        const sh = shapeOf(obj), kinds = new Map(obj.constructor.$fields().map(([n, , k]) => [n, k]));
        for (const k of sh.keys) {
            const q = JSON.stringify(k), j = cols.length, kd = kinds.get(k);
            owner.push(at); key.push(k);
            if (kd?.rec && obj[k] !== null && typeof obj[k] === 'object' && shapeOf(obj[k])) {
                const sub = `r${++r}`;
                cols.push('self');
                lines.read.push(`const ${sub} = ${ref}[${q}]; d[o + ${j}] = ${sub};`);
                lines.same.push(`const ${sub} = ${ref}[${q}]; if (${sub} !== d[o + ${j}]) return false;`);
                add(obj[k], sub, j);
            } else {
                cols.push(sh.scalars.includes(k) ? 'scalar' : 'kid');
                lines.read.push(`d[o + ${j}] = ${ref}[${q}];`);
                lines.same.push(`if (${ref}[${q}] !== d[o + ${j}]) return false;`);
            }
        }
    };
    cols.push('self');
    add(e0, 'e', 0);
    const K = cols.length;
    const kids = cols.map((c, j) => (c === 'kid' ? `if (typeof d[o + ${j}] === 'object') visit(d[o + ${j}]);` : '')).filter(Boolean);
    return {
        C: e0.constructor, K, owner, key,
        // the flat list, or null if an element is not of the class
        read: new Function('a', 'C', `const d = new Array(a.length * ${K});
for (let i = 0, o = 0; i < a.length; i++, o += ${K}) {
const e = a[i]; if (e === null || typeof e !== 'object' || e.constructor !== C) return null; d[o] = e;
${lines.read.join('\n')}
}
return d;`),
        same: new Function('a', 'd', `if (a.length * ${K} !== d.length) return false;
for (let i = 0, o = 0; i < a.length; i++, o += ${K}) {
const e = a[i]; if (e !== d[o]) return false;
${lines.same.join('\n')}
}
return true;`),
        kids: new Function('d', 'visit', kids.length ? `for (let o = 0; o < d.length; o += ${K}) {\n${kids.join('\n')}\n}` : ''),
        // check mode: every record in the list has its class's fields (checkShape)
        records: (d) => d.filter((x, i) => cols[i % K] === 'self'),
    };
}
/** A table's capture: the table's functions and the flat list. */
class Flat { constructor(t, d) { this.t = t; this.d = d; } }

/**
 * Put flat list d of table tb back into array a. `now` is the array's list as captured just
 * before (same table and length), or null: a value equal there, for the same record, is
 * already in place.
 */
function writeFlat(a, tb, d, now) {
    const { K, owner, key } = tb, n = d.length / K;
    if (a.length !== n) a.length = n;
    for (let i = 0, o = 0; i < n; i++, o += K) {
        if (a[i] !== d[o]) a[i] = d[o];
        for (let j = 1; j < K; j++) {
            const x = d[o + j], rec = d[o + owner[j]];
            if (now && now[o + j] === x && now[o + owner[j]] === rec) continue;
            if (rec[key[j]] !== x) rec[key[j]] = x;
        }
    }
}

/** Check mode: an instance has exactly its class's compiled fields, and no object in a scalar one. */
function checkShape(v, sh) {
    const own = Object.keys(v).filter((k) => !k.startsWith('__'));
    const extra = own.filter((k) => !sh.keys.includes(k));
    const objs = sh.scalars.filter((k) => v[k] !== null && typeof v[k] === 'object');
    if (extra.length || objs.length) throw new Error(`undo: a ${v.constructor.name} has fields its class shape lacks (${extra}) or objects in scalar fields (${objs})`);
}

/**
 * The object graph from `roots`, less the objects in `skip`: a Map of object -> shallow copy,
 * reusing prev's copy of an unchanged object. With `owned`, only the memory the roots own
 * (records and arrays they embed or hold), not what their pointers lead to.
 */
function walk(roots, skip, prev, owned = false, check = false) {
    const copies = new Map();
    const stack = [];   // pairs: a copy, and its shape (a record's), table (a Flat's list) or null (a list's: array, Map, Set)
    const visit = (v) => {
        // callers pass objects and null only; STALE (a pointer read back from a save file, which
        // traps when used) is a value like a number: the restore code never follows it
        if (v === null || v === STALE) return;
        if (v instanceof Ptr) { if (!owned) visit(v.buf); return; }
        if (v instanceof FieldRef) { if (!owned) visit(v.obj); return; }
        if (v instanceof ElemPtr) { if (!owned) visit(v.__arr); return; }
        if (copies.has(v) || skip.has(v)) return;
        const pc = prev && prev.get(v);
        const sh = shapeOf(v);
        if (sh) {
            if (check) checkShape(v, sh);
            const c = pc && sh.same(v, pc) ? pc : sh.copy(v);
            copies.set(v, c);
            stack.push(c, sh);
            return;
        }
        if (ArrayBuffer.isView(v)) {
            // the Lua heap (heapState) and string literals: never copied, and skipped from now on
            if (v.buffer === heapBytes.buffer || isLiteral(v)) { skip.add(v); return; }
            const b = bytesOf(v);
            copies.set(v, pc && sameBytes(b, pc) ? pc : b.slice());
            return;
        }
        let c;
        const tb = Array.isArray(v) && v.length ? tableOf(v) : null;
        if (tb) {
            let f = pc instanceof Flat && pc.t === tb && tb.same(v, pc.d) ? pc : null;
            if (!f) { const d = tb.read(v, tb.C); if (d) f = new Flat(tb, d); }
            if (f) {
                if (check) for (const x of tb.records(f.d)) checkShape(x, shapeOf(x));
                copies.set(v, f);
                stack.push(f.d, tb);
                return;
            }
            // not all of one class: an ordinary array
        }
        if (Array.isArray(v)) c = pc && !(pc instanceof Flat) && sameList(pc, v) ? pc : v.slice();
        else if (v instanceof Map || v instanceof Set) { const e = entries(v); c = pc && sameList(pc, e) ? pc : e; }
        else {
            // the generic record path
            const keys = Object.keys(v);
            let same = !!pc;
            for (let i = 0; same && i < keys.length; i++) same = keys[i].startsWith('__') || v[keys[i]] === pc[keys[i]];
            if (same) c = pc;
            else {
                c = {};
                for (const k of keys) if (!k.startsWith('__')) c[k] = v[k];
            }
            copies.set(v, c);
            stack.push(Object.values(c), null);
            return;
        }
        copies.set(v, c);
        stack.push(c, null);
    };
    for (const v of roots) if (typeof v === 'object') visit(v);
    while (stack.length) {
        const sh = stack.pop(), c = stack.pop();
        if (sh) sh.kids(c, visit);
        else for (let i = 0; i < c.length; i++) if (typeof c[i] === 'object') visit(c[i]);
    }
    return copies;
}

/** The module state by name: without the LEFT_OUT and FIXED parts, or (only) just those of one. */
function moduleState(only) {
    return staticsList.map(({ module, get }) => {
        const vals = get();
        for (const k of Object.keys(vals)) {
            const part = LEFT_OUT[module]?.test(k) ? 'left' : FIXED[module]?.test(k) ? 'fixed' : null;
            if (only ? part !== only : part) delete vals[k];
        }
        return vals;
    });
}

/** One game's state captures (a History owns one). */
export class EngineState {
    constructor({ check = false } = {}) {
        this.check = check;
        this.skip = null;       // every object of the LEFT_OUT and FIXED parts (first capture)
        this.fixed = null;      // FIXED as first captured, for the check
        this.prev = null;       // the last capture's copies
    }

    /** The engine's state (see the top of this file). */
    capture() {
        if (!this.skip) {
            // found once: no path walks into these parts
            const none = new Set();
            this.skip = new Set(walk(moduleState('left').flatMap(Object.values), none, null, true).keys());
            this.fixed = walk(moduleState('fixed').flatMap(Object.values), none, null, true);
            for (const v of this.fixed.keys()) this.skip.add(v);
        } else if (this.check) {
            for (const [v, c] of walk(moduleState('fixed').flatMap(Object.values), new Set(), this.fixed, true)) {
                const was = this.fixed.get(v);
                if (c !== was) {
                    const keys = Array.isArray(c) || ArrayBuffer.isView(c) ? [] : Object.keys(c).filter((k) => c[k] !== was[k]);
                    throw new Error(`undo: a table taken as fixed changed (${v.constructor?.name}${keys.map((k) => ` .${k}: ${was[k]} -> ${c[k]}`).join(',')})`);
                }
            }
        }
        const statics = moduleState(null);
        const copies = this.live(statics, this.check);
        this.prev = copies;
        return { copies, statics, heap: heapState(), journal: journal.pos };
    }

    /** The copies a capture of the live state would keep now (statics: moduleState(null)). */
    live(statics, check = false) {
        return walk([...statics.flatMap(Object.values), $G], this.skip, this.prev, false, check);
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
    restore(s) {
        const now = this.live(moduleState(null));
        for (const [v, c] of s.copies) {
            const n = now.get(v);
            if (n === c) continue;
            if (c instanceof Flat) writeFlat(v, c.t, c.d, n instanceof Flat && n.t === c.t && n.d.length === c.d.length ? n.d : null);
            else if (ArrayBuffer.isView(v)) bytesOf(v).set(c);
            else if (Array.isArray(v)) { if (v.length !== c.length) v.length = c.length; for (let i = 0; i < c.length; i++) if (v[i] !== c[i]) v[i] = c[i]; }
            else if (v instanceof Map) { if (!sameList(c, entries(v))) { v.clear(); for (let i = 0; i < c.length; i += 2) v.set(c[i], c[i + 1]); } }
            else if (v instanceof Set) { if (!sameList(c, entries(v))) { v.clear(); for (const x of c) v.add(x); } }
            else for (const k in c) if (v[k] !== c[k]) v[k] = c[k];
        }
        staticsList.forEach(({ get, set }, i) => {
            const was = s.statics[i];
            if (set && Object.entries(get()).some(([k, x]) => k in was && x !== was[k])) set(was);
        });
        setHeapState(s.heap);
        journalSeek(s.journal);
        this.prev = s.copies;
    }
}
