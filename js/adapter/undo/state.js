// js/adapter/undo/state.js: a history point's state (phase2/UNDO.md; method/phase2-design.md a).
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
// A capture copies the object graph from the module state (js/crt/snapshot.js copyGraph: a
// shallow copy of every object it reaches); a restore writes the copies back into the same
// objects (writeBack). So every object, identity and reference is as it was at the point:
// objects made since are no longer reached, and objects let go of since are back. An object
// unchanged since the previous capture shares that capture's copy, and a restore leaves alone
// every object whose copy the live state still shares.
//
// A point keeps its copies as two arrays, objects[i] copied as copies[i], not as copyGraph()'s
// Map: a Map of a capture's 4,561 entries (seed0360) takes about 225 KiB, the two arrays a
// tenth of that (tools/undo/memory.mjs). Only the newest capture's Map is kept, for the next copy
// to share its unchanged copies (copyGraph's `previous`); a restore makes it anew from the
// point's arrays.
//
// Not walked:
//   - scratch space (LEFT_OUT);
//   - tables that never change after startup (FIXED). With check on, every capture verifies
//     that they did not (tools/undo/fuzz.mjs).
import { $G } from '../../nh/globals.js';
import { staticsList } from '../../crt/statics.js';
import { copyGraph, writeBack } from '../../crt/snapshot.js';
import { heapState as luaHeapState, setHeapState as setLuaHeapState } from '../../crt/heap.js';
import { journal, journalSeek } from '../../crt/fs.js';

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

/** The parts of the module state: undone (captured and restored), left out, and fixed. */
const PART = Object.freeze({ UNDONE: 'undone', LEFT_OUT: 'left out', FIXED: 'fixed' });
const partOf = (module, name) => (LEFT_OUT[module]?.test(name) ? PART.LEFT_OUT : FIXED[module]?.test(name) ? PART.FIXED : PART.UNDONE);

/** Every module's statics in one part, by name: one object per module, in staticsList order. */
function staticsIn(part) {
    return staticsList.map(({ module, get }) => {
        const values = get();
        for (const name of Object.keys(values)) if (partOf(module, name) !== part) delete values[name];
        return values;
    });
}
/** The values of staticsIn()'s objects: the roots of a copy. */
const valuesOf = (statics) => statics.flatMap(Object.values);

/** One game's state captures (a History owns one). */
export class EngineState {
    constructor({ check = false } = {}) {
        this.check = check;
        this.skip = null;       // every object of the LEFT_OUT and FIXED parts (first capture)
        this.fixed = null;      // FIXED as first captured, for the check
        this.previous = null;   // the copies of the last capture or restore, as copyGraph()'s Map
    }

    /** The engine's state (see the top of this file). */
    capture() {
        if (!this.skip) this.setAside();
        else if (this.check) this.checkFixed();
        const statics = staticsIn(PART.UNDONE);
        const copyMap = this.copyLive(statics, this.check);
        this.previous = copyMap;
        return { objects: [...copyMap.keys()], copies: [...copyMap.values()], statics, luaHeap: luaHeapState(), journal: journal.pos };
    }

    /** First capture: the objects of the LEFT_OUT and FIXED parts, which no capture walks into. */
    setAside() {
        const owned = { skip: new Set(), ownedOnly: true };
        this.skip = new Set(copyGraph(valuesOf(staticsIn(PART.LEFT_OUT)), owned).keys());
        this.fixed = copyGraph(valuesOf(staticsIn(PART.FIXED)), owned);
        for (const object of this.fixed.keys()) this.skip.add(object);
    }

    /** Check mode: the tables taken as fixed are as first captured. */
    checkFixed() {
        const now = copyGraph(valuesOf(staticsIn(PART.FIXED)), { skip: new Set(), previous: this.fixed, ownedOnly: true });
        for (const [object, copy] of now) {
            const was = this.fixed.get(object);
            if (copy === was) continue;
            const changed = Array.isArray(copy) || ArrayBuffer.isView(copy) ? [] : Object.keys(copy).filter((name) => copy[name] !== was[name]);
            throw new Error(`undo: a table taken as fixed changed (${object.constructor?.name}${changed.map((name) => ` .${name}: ${was[name]} -> ${copy[name]}`).join(',')})`);
        }
    }

    /** The copies a capture of the live state would keep now (statics: staticsIn(PART.UNDONE)). */
    copyLive(statics, check = false) {
        return copyGraph([...valuesOf(statics), $G], { skip: this.skip, previous: this.previous, check });
    }

    /**
     * Put back a capture, before the next key. The live state is copied first, so that
     * writeBack() leaves alone every object that has not changed since the point.
     */
    restore(point) {
        const live = this.copyLive(staticsIn(PART.UNDONE));
        const { objects, copies } = point;
        const copyMap = new Map();
        for (let i = 0; i < objects.length; i++) {
            writeBack(objects[i], copies[i], live.get(objects[i]));
            copyMap.set(objects[i], copies[i]);
        }
        this.restoreStatics(point.statics);
        setLuaHeapState(point.luaHeap);
        journalSeek(point.journal);
        this.previous = copyMap;
    }

    /** The statics bound to another value than at the point are set back (records and arrays were written in place). */
    restoreStatics(saved) {
        staticsList.forEach(({ get, set }, i) => {
            const was = saved[i];
            if (set && Object.entries(get()).some(([name, value]) => name in was && value !== was[name])) set(was);
        });
    }
}
