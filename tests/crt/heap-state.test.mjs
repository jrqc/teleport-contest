// js/crt/heap.js heapState()/setHeapState(), as the undo history uses them: a state put back
// holds the handles its memory refers to, also after a state with fewer handles was put back
// in between (an undo past the handle's making, then a redo: the undo fuzz's special:2116,
// where a Lua state's handle was gone when the save after the redo closed it).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as heap from '../../js/crt/heap.js';
import { CTrap } from '../../js/crt/int.js';

test('an undo past a handle and a redo back keep the handle', () => {
    heap.reset();
    const cell = heap.malloc(8);
    const before = heap.heapState();
    const thing = { name: 'a Lua state' };
    const h = heap.handle(thing);
    heap.stp(cell, h);
    const after = heap.heapState();
    heap.setHeapState(before);          // undo: the handle did not exist yet
    assert.throws(() => heap.deref(h), CTrap);
    heap.setHeapState(after);           // redo
    assert.equal(heap.u32[cell >>> 2], h);
    assert.equal(heap.deref(h), thing);
    assert.equal(heap.handle(thing), h);   // and the object keeps its handle
    heap.reset();
});
