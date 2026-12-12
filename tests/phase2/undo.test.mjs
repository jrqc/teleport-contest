// Undo and redo rules of phase2/UNDO.md that the differential fuzzer (tools/undo/fuzz.mjs)
// does not reach: cancelled # prompts, the extmenu menu, prefixes, an all-zero count, the
// option turned off, the number pad, the history limit, the conduct line and a game started by
// importLivesnap. Each plays the kit's example game (a debug-mode Valkyrie) with a few extra
// options, or imports one of its records.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSession } from '../../phase2-adapter.mjs';
import { u } from '../../js/nh/decl.js';

const ex = JSON.parse(readFileSync(new URL('../../phase2/example/session.json', import.meta.url), 'utf8'));
const base = ex.segments[0].config;
const withRc = (extra, more = {}) => ({ ...base, nethackrc: base.nethackrc + extra, ...more });
const ZU = '\x1a', ESC = '\x1b';

/** Play `keys` (one string, each character a key); the observations, the first being the launch's. */
async function play(config, keys) {
    const { session, observation } = await createSession(config);
    const obs = [observation];
    for (const k of keys) obs.push(await session.step(k));
    await session.close();
    return obs;
}
const view = (o) => ({ phase: o.phase, turn: o.turn, screen: o.screen });
const text = (o) => o.screen.cells.map((r) => r.map((c) => c.ch).join('')).join('\n');
/** An undo or redo observation: the boundary's screen and turn, no PRNG calls, no frames. */
function assertReturn(o, target) {
    assert.deepEqual(view(o), view(target));
    assert.deepEqual(o.rng, []);
    assert.deepEqual(o.animationFrames, []);
}

test('^Z undoes one move, #redo replays it; a count undoes that many', async () => {
    const o = await play(base, ` sss${ZU}#redo\n2${ZU}`);
    // 0 launch, 1 ' ', 2-4 's', 5 ^Z, 6-11 '#redo\n', 12 '2', 13 ^Z
    assertReturn(o[5], o[3]);
    assertReturn(o[11], o[4]);
    assert.equal(o[12].phase, 'prompt');   // a count partway through being typed
    assertReturn(o[13], o[2]);
});

test('after a prefix (F) the rest of the command is a prompt, and ^Z is an ordinary key there', async () => {
    const o = await play(base, ` sF${ZU}`);
    assert.equal(o[3].phase, 'prompt');
    assert.match(text(o[4]), /The 'F' prefix should be followed by a movement command/);
    assert.equal(o[4].phase, 'command');
});

test('an all-zero count is no undo: the game gets ^Z, and that is a move', async () => {
    const o = await play(base, ` s0${ZU}${ZU}`);
    assert.notDeepEqual(view(o[4]), view(o[2]));
    assertReturn(o[5], o[2]);   // undoing the 0^Z move
});

test('a # prompt cancelled with moves waiting goes back to the screen before #, and keeps them', async () => {
    const o = await play(base, ` ss${ZU}#${ESC}#redo\n`);
    // 4 ^Z, 5 '#', 6 Esc, 7-12 '#redo\n'
    assertReturn(o[4], o[2]);
    assertReturn(o[6], o[4]);
    assertReturn(o[12], o[3]);
    assert.equal(Number(u.uconduct.reserved1), 0);
});

test('a # prompt cancelled with no moves waiting stays, and its keys join the move before', async () => {
    const o = await play(base, ` s#${ESC}s${ZU}${ZU}#redo\n`);
    // 2 's', 3 '#', 4 Esc (the cancel), 5 's', 6 ^Z, 7 ^Z, 8-13 '#redo\n'
    assert.equal(o[4].phase, 'command');
    assertReturn(o[6], o[4]);   // the point after the first 's' now shows the cancel's screen
    assertReturn(o[7], o[1]);
    assertReturn(o[13], o[4]);
});

test('extmenu: a cancelled # menu is no move', async () => {
    const o = await play(withRc('OPTIONS=extmenu\n'), ` ss${ZU}#${ESC}${ZU}`);
    // 4 ^Z, 5 '#' (the menu), 6 Esc, 7 ^Z
    assertReturn(o[4], o[2]);
    assert.equal(o[5].phase, 'prompt');
    assertReturn(o[6], o[4]);
    assertReturn(o[7], o[1]);
    assert.equal(Number(u.uconduct.reserved1), 0);
});

test('undo off: a bare #undo changes nothing, a counted one is an unknown command', async () => {
    const o = await play(withRc('OPTIONS=!undo\n'), ` s#undo\n#undo 2\n`);
    // 2 's', 3-8 '#undo\n', 9-16 '#undo 2\n'
    assertReturn(o[8], o[2]);
    assert.match(text(o[16]), /#undo 2: unknown extended command/);
});

test('number_pad: n2^Z undoes two moves', async () => {
    const o = await play(withRc('OPTIONS=number_pad:1\n'), ` sssn2${ZU}`);
    assert.equal(o[5].phase, 'prompt');
    assertReturn(o[7], o[2]);
});

test('number_pad:-1: ^Y undoes', async () => {
    const o = await play(withRc('OPTIONS=number_pad:-1\n'), ` ss\x19`);
    assertReturn(o[4], o[2]);
});

test('historyLimit: undo goes back as far as the history keeps', async () => {
    const o = await play({ ...base, historyLimit: 2 }, ` ssss#undo 9\n`);
    // 1 ' ', 2-5 's': the points kept are 3, 4 and 5
    assertReturn(o[o.length - 1], o[3]);
});

test('the undo conduct: a move after undoing raises it, and #conduct lists it', async () => {
    const o = await play(base, ` ss${ZU}s#conduct\n`);
    assert.equal(Number(u.uconduct.reserved1), 1);
    assert.match(text(o[o.length - 1]), /You have used undo once\./);
});

test('an engraving wiped after a point is whole again on undo (its text lies past the record)', async () => {
    // struct engr keeps its text in bytes allocated past the record (js/crt/alloc.js __tail);
    // wipe_engr_at rubs letters out in place, so only a capture of those bytes undoes it
    const { engr_at, wipe_engr_at } = await import('../../js/nh/engrave.js');
    const { session } = await createSession(base);
    for (const key of ' E-\nElbereth\n') await session.step(key);
    const engraving = engr_at(u.ux, u.uy);
    const written = Array.from(engraving.__tail);
    await wipe_engr_at(u.ux, u.uy, 8, 1);
    assert.notDeepEqual(Array.from(engraving.__tail), written);
    await session.step('s');
    await session.step(ZU);
    assert.equal(engr_at(u.ux, u.uy), engraving);
    assert.deepEqual(Array.from(engraving.__tail), written);
    await session.close();
});

test('a game started by importLivesnap: a counted ^Z back to the load point, the same moves again, #redo N', async () => {
    // UNDO.md: an imported game's history starts at the restored boundary, and the performance
    // workloads start with an import. Both kit records: the base game and the Quendor one.
    const { example, kitRecord, withModuleFiles } = await import('../../tools/livesnap/lib.mjs');
    const { importLivesnap } = await import('../../phase2-adapter.mjs');
    for (const segment of example.segments.filter((s) => s.load)) {
        const record = kitRecord(segment.load.record);
        const { session, observation: start } = await importLivesnap(structuredClone(record), withModuleFiles({ ...record.config, historyLimit: 250 }), {});
        const keys = ['\x12'.repeat(20), ...segment.keys.map((k) => (k === '\r' ? '\n' : k))].join('');
        const first = [];
        for (const k of keys) first.push(await session.step(k));
        const moves = first.filter((o) => o.phase === 'command').length;
        let o;
        for (const k of `${moves}${ZU}`) o = await session.step(k);
        assertReturn(o, start);
        for (const [i, k] of [...keys].entries()) assert.deepEqual(await session.step(k), first[i], `${segment.load.record}: key ${i} again`);
        for (const k of `${moves}${ZU}#redo ${moves}\n`) o = await session.step(k);
        assertReturn(o, first.at(-1));
        await session.close();
    }
});
