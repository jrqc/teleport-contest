// tests/phase2/objects.test.mjs: what a module's object types declare (fixed, holds, invokable,
// like a box or the novel), the object_used hook, a module's artifacts, the pick_lock hook and a
// save of a game with a module (phase2/extensions/API.md sections 1 to 3; c-patches 017, 020,
// 021, 024), played through the
// adapter with the module tests/phase2/fixtures/objtest, which places its objects when the hero
// searches (s): an anvil (a fixture) at the hero's feet, then a tin egg (a box that holds
// nothing, invokable), a pamphlet (a novel), a brass token (like a sack) and a leaflet (a novel
// with a passage) to carry, then a locked tin egg at the hero's feet; then its artifacts, the
// Golden Egg (identified) and Plain Token (not), and a skeleton key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createSession } from '../../phase2-adapter.mjs';
import { InMemoryStorage } from '../../js/storage.js';
import { p2_artifacts } from '../../js/nh/artifact.js';
import { NROFARTIFACTS } from '../../js/nh/hack.h.js';

const example = JSON.parse(readFileSync(new URL('../../phase2/example/session.json', import.meta.url), 'utf8'));
const fixture = new URL('./fixtures/objtest/', import.meta.url);

/** The example's first game with the objtest module, whose `objects` or `artifacts` a test may replace. */
function config(objects = null, artifacts = null) {
    const files = Object.fromEntries(readdirSync(fixture).map((name) => [name, readFileSync(new URL(name, fixture), 'utf8')]));
    if (objects) files['index.mjs'] = files['index.mjs'].replace(/objects: \[[^\]]*\]/, `objects: ${JSON.stringify(objects)}`);
    if (artifacts) files['index.mjs'] = files['index.mjs'].replace(/artifacts: \[[^\]]*\]/, `artifacts: ${JSON.stringify(artifacts)}`);
    const base = example.segments[0].config;
    return { ...base, nethackrc: base.nethackrc.replace('mods:none', 'mods:objtest'), jsModules: [{ id: 'objtest', entry: 'index.mjs', files }] };
}

/**
 * Plays `keys` (after the intro's --More--); returns each key's { top, rows, turn, phase, shown }.
 * With `more`, a space answers each --More-- a key brings, and `shown` lists every top line the
 * key showed.
 */
async function play(keys, { more = false } = {}) {
    const { session } = await createSession(config());
    const seen = [];
    const rowsOf = (observation) => observation.screen.cells.map((row) => row.map((cell) => cell.ch).join('').trimEnd());
    for (const key of ` ${keys}`) {
        let observation = await session.step(key);
        const shown = [rowsOf(observation)[0].trim()];
        while (more && observation.phase === 'prompt' && shown.at(-1).endsWith('--More--')) {
            observation = await session.step(' ');
            shown.push(rowsOf(observation)[0].trim());
        }
        const rows = rowsOf(observation);
        seen.push({ top: rows[0].trim(), rows, turn: observation.turn, phase: observation.phase, shown });
    }
    await session.close();
    return seen.slice(1);
}
const last = (seen) => seen[seen.length - 1];
/** Every top line `seen` showed, in order. */
const shownLines = (seen) => seen.flatMap(({ shown }) => shown);
/** The hero's square on the last screen of `seen`, as "x,y". */
function heroAt(seen) {
    const { rows } = last(seen);
    const y = rows.findIndex((row, i) => i > 0 && i < 22 && row.includes('@'));
    return `${rows[y].indexOf('@') + 1},${y - 1}`;
}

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

test('api.passage: a text window of the passage\'s lines, broken at 76 columns, read in the turn', async () => {
    const seen = await play('ssrh');
    const window = last(seen).rows.slice(0, 7).map((row) => row.trim().replace(/^[┌│] /, ''));
    assert.deepEqual(window, [
        'WELCOME TO THE TEST!',
        'Test leaflets are read by tests, which check that every word of them is',
        'where it should be, Test leaflets are read by tests, which check that every',
        'word of them is where it should be,',
        'x'.repeat(76),
        'x'.repeat(24),
        '--More--',
    ]);
    assert.equal(last(seen).turn, seen[1].turn);
    const after = await play('ssrh ');
    assert.equal(last(after).turn, seen[1].turn + 1);
});

test('a module artifact: named and identified as it is made, all but its curse status; one at a time', async () => {
    const seen = await play('ssss', { more: true });
    assert.ok(shownLines(seen).includes('i - the unlocked Golden Egg.--More--'), shownLines(seen).join('\n'));
    assert.equal(last(seen).top, '(artifact objtest:golden called The Golden Egg; again null)');
});

test('a module artifact used up is kept by its module, which may make it again', async () => {
    const seen = await play('sssss', { more: true });
    assert.match(last(seen).top, /^\w - the unlocked Golden Egg\.  \(consumed true; remade objtest:golden\)$/);
});

test('a module artifact not declared identified is named, not identified', async () => {
    const seen = await play('ssssss', { more: true });
    assert.match(last(seen).top, /^\w - a brass token named Plain Token\.$/);
});

test('pick_lock on a box: refused once with no time passing, then the attempt runs', async () => {
    // the seventh search gives a skeleton key ("a key" to a Valkyrie); the locked tin egg is on
    // top at the hero's feet
    const searched = await play('sssssss', { more: true });
    const letter = shownLines(searched).map((line) => line.match(/^(\w) - a key\./)?.[1]).find(Boolean);
    assert.ok(letter, shownLines(searched).join('\n'));
    const apply = `a${letter}.y`;   // here (.), "There is a locked tin egg here; unlock it?" y
    const refused = await play(`sssssss${apply}`, { more: true });
    assert.equal(last(refused).top, `(pick_lock box objtest:egg with skeleton key at ${heroAt(refused)}: no)`);
    assert.equal(last(refused).turn, refused[6].turn);
    const tried = await play(`sssssss${apply}${apply}`, { more: true });
    assert.ok(shownLines(tried).some((line) => line.includes(': go)')), shownLines(tried).join('\n'));
    assert.ok(shownLines(tried).includes('You succeed in unlocking the box.'), shownLines(tried).join('\n'));
    assert.ok(last(tried).turn > refused[6].turn);
});

test('the module artifacts follow NetHack\'s while the game runs, and are gone after it', async () => {
    const { session } = await createSession(config());
    assert.equal(p2_artifacts(), NROFARTIFACTS + 2);
    await session.close();
    assert.equal(p2_artifacts(), NROFARTIFACTS);
});

test('an artifact spec is refused for its object, name, cost or identified', async () => {
    const refused = (artifact, why) => assert.rejects(createSession(config(null, [{ id: 'objtest:thing', object: 'objtest:egg', name: 'Thing', ...artifact }])), why);
    await refused({ object: 'large box' }, /none of the module's own object types/);
    await refused({ name: 'Excalibur' }, /the name 'Excalibur' is taken/);
    await refused({ name: 'a:b' }, /no ':'/);
    await refused({ cost: 100001 }, /cost is an integer from 0 to 100000/);
    await refused({ identified: 'yes' }, /identified is true or false/);
});

test('an object spec is refused for a bad fixed, holds or invokable', async () => {
    const refused = (spec, why) => assert.rejects(createSession(config([{ id: 'objtest:thing', ...spec }])), why);
    await refused({ like: 'sack', holds: false }, /only a type made like 'large box' or 'chest'/);
    await refused({ like: 'large box', holds: 'no' }, /holds is true or false/);
    await refused({ like: 'large box', fixed: '' }, /fixed is a line/);
    await refused({ like: 'large box', fixed: 'x'.repeat(81) }, /fixed is a line/);
    await refused({ like: 'large box', invokable: 1 }, /invokable is true or false/);
});

test('a game saved with a module restores with it: its types, its artifact and its api.state', async () => {
    const storage = new InMemoryStorage();
    const topLine = (observation) => observation.screen.cells[0].map((cell) => cell.ch).join('').trim();
    /** Plays one key, then a space for each --More--; returns every top line shown. */
    const play = async (session, key) => {
        let observation = await session.step(key);
        const shown = [topLine(observation)];
        for (let i = 0; i < 20 && observation.phase === 'prompt' && shown.at(-1).endsWith('--More--'); i++) {
            observation = await session.step(' ');
            shown.push(topLine(observation));
        }
        return { observation, shown };
    };
    // four searches make the Golden Egg; then S y saves the game, which ends the session's game
    const saving = (await createSession(config(), { storage })).session;
    for (const key of ' ssss') await play(saving, key);
    await play(saving, 'S');
    assert.equal((await play(saving, 'y')).observation.phase, 'terminal');
    await saving.close();
    // restored ("welcome back", then debug mode's question whether to keep the save file: no)
    const { session, observation: restored } = await createSession(config(), { storage });
    let shown = [topLine(restored)];
    assert.match(shown[0], /welcome back/);
    ({ shown } = await play(session, ' '));
    assert.match(shown.at(-1), /keep the save file/);
    assert.equal((await play(session, 'n')).observation.phase, 'command');
    // the fifth search uses the state the first four left (the egg's oid) to use the egg up and
    // make it again, which needs the module's types and its artifact
    ({ shown } = await play(session, 's'));
    await session.close();
    assert.ok(shown.some((line) => /the unlocked Golden Egg\.  \(consumed true; remade objtest:golden\)$/.test(line)), shown.join('\n'));
});
