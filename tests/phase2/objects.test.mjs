// tests/phase2/objects.test.mjs: what a module's object types declare (fixed, holds, invokable,
// like a box or the novel) and the object_used hook (phase2/extensions/API.md sections 2 and 3;
// c-patch 017), played through the adapter with the module tests/phase2/fixtures/objtest, which
// places its objects when the hero searches (s): an anvil (a fixture) at the hero's feet, then a
// tin egg (a box that holds nothing, invokable), a pamphlet (a novel) and a brass token (like a
// sack) to carry, then a locked tin egg at the hero's feet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createSession } from '../../phase2-adapter.mjs';

const example = JSON.parse(readFileSync(new URL('../../phase2/example/session.json', import.meta.url), 'utf8'));
const fixture = new URL('./fixtures/objtest/', import.meta.url);

/** The example's first game with the objtest module, whose spec `objects` may replace. */
function config(objects = null) {
    const files = Object.fromEntries(readdirSync(fixture).map((name) => [name, readFileSync(new URL(name, fixture), 'utf8')]));
    if (objects) files['index.mjs'] = files['index.mjs'].replace(/objects: \[[^\]]*\]/, `objects: ${JSON.stringify(objects)}`);
    const base = example.segments[0].config;
    return { ...base, nethackrc: base.nethackrc.replace('mods:none', 'mods:objtest'), jsModules: [{ id: 'objtest', entry: 'index.mjs', files }] };
}

/** Plays `keys` (after the intro's --More--); returns each key's { top, rows, turn, phase }. */
async function play(keys) {
    const { session } = await createSession(config());
    const seen = [];
    for (const key of ` ${keys}`) {
        const observation = await session.step(key);
        const rows = observation.screen.cells.map((row) => row.map((cell) => cell.ch).join('').trimEnd());
        seen.push({ top: rows[0].trim(), rows, turn: observation.turn, phase: observation.phase });
    }
    await session.close();
    return seen.slice(1);
}
const last = (seen) => seen[seen.length - 1];

test('a fixture: picking it up is refused with its line, and the attempt takes the turn', async () => {
    const seen = await play('s,');
    assert.equal(last(seen).top, 'The anvil is bolted to the floor.');
    assert.equal(last(seen).turn, seen[0].turn + 1);
});

test('an invokable type: #invoke offers it, and invoking it is its module\'s', async () => {
    const seen = await play('ss#invoke\ne');
    assert.equal(seen[seen.length - 2].top, 'What do you want to invoke? [e or ?*]');
    assert.equal(last(seen).top, 'The tin egg whirs.');
    assert.equal(last(seen).turn, seen[1].turn + 1);
});

test('a novel read by its module and used up ("used_up")', async () => {
    const seen = await play('ssrfi');
    assert.equal(seen[seen.length - 2].top, 'You read the pamphlet and throw it away.');
    const inventory = last(seen).rows.join('\n');
    assert.match(inventory, /e - a tin egg/);
    assert.doesNotMatch(inventory, /pamphlet/);
});

test('a module object no listener applies: not a box, so NetHack cannot use it (no time)', async () => {
    const seen = await play('ssag');
    assert.equal(last(seen).top, "Sorry, I don't know how to use that.");
    assert.equal(last(seen).turn, seen[1].turn);
});

test('a box that holds nothing: nothing fits into it, and it is never called empty', async () => {
    const stashed = await play('ssaesb');
    assert.equal(last(stashed).top, 'You cannot fit the dagger into the tin egg.');
    // looked into (":"), so its contents are known: still "an unlocked tin egg"
    const seen = await play('ssae:\x1b\x1bi');
    assert.equal(seen[seen.length - 2].top, '(loot: tin egg)');
    assert.match(last(seen).rows.join('\n'), /e - an unlocked tin egg\n/);
});

test('loot and broken: #tip of an empty box, and #force breaking a lock', async () => {
    const tipped = await play('ss#tip\nne');
    assert.equal(last(tipped).top, 'The tin egg is empty.  (loot: tin egg)');
    const forced = await play('sss#force\ny\n');
    assert.equal(last(forced).top, 'You succeed in forcing the lock.  (broken: tin egg)');
});

test('an object spec is refused for a bad fixed, holds or invokable', async () => {
    const refused = (spec, why) => assert.rejects(createSession(config([{ id: 'objtest:thing', ...spec }])), why);
    await refused({ like: 'sack', holds: false }, /only a type made like 'large box' or 'chest'/);
    await refused({ like: 'large box', holds: 'no' }, /holds is true or false/);
    await refused({ like: 'large box', fixed: '' }, /fixed is a line/);
    await refused({ like: 'large box', fixed: 'x'.repeat(81) }, /fixed is a line/);
    await refused({ like: 'large box', invokable: 1 }, /invokable is true or false/);
});
