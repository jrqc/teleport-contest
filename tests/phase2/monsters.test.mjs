// tests/phase2/monsters.test.mjs: the monster hooks (monster_action, monster_attack_hero,
// monster_killed), chat and pickup (phase2/extensions/API.md section 3; c-patch 018), played
// through the adapter with the module tests/phase2/fixtures/montest, which places a gnat swarm (a
// module monster made like a jackal) beside the hero when the hero first searches (s). Its
// listeners print what they see.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createSession } from '../../phase2-adapter.mjs';
import { mons } from '../../js/nh/monst.js';
import { NUMMONS } from '../../js/nh/permonst.h.js';

const example = JSON.parse(readFileSync(new URL('../../phase2/example/session.json', import.meta.url), 'utf8'));
const fixture = new URL('./fixtures/montest/', import.meta.url);

/** The example's first game with the montest module; without a pet unless `pet`. */
function config(pet) {
    const files = Object.fromEntries(readdirSync(fixture).map((name) => [name, readFileSync(new URL(name, fixture), 'utf8')]));
    const base = example.segments[0].config;
    const nethackrc = base.nethackrc.replace('mods:none', 'mods:montest').replace(/\n?$/, '\n') + (pet ? '' : 'OPTIONS=pettype:none\n');
    return { ...base, nethackrc, jsModules: [{ id: 'montest', entry: 'index.mjs', files }] };
}

/**
 * Plays `keys` after the intro, a space for each --More--. Returns every top line shown after the
 * intro, in order, and the turn before and after the keys.
 */
async function play(keys, { pet = false } = {}) {
    const { session } = await createSession(config(pet));
    const lines = [];
    const top = (observation) => observation.screen.cells[0].map((cell) => cell.ch).join('').trim();
    const step = async (key) => {
        let observation = await session.step(key);
        while (top(observation)) {
            if (lines.at(-1) !== top(observation)) lines.push(top(observation));
            if (observation.phase !== 'prompt' || !top(observation).endsWith('--More--')) break;
            observation = await session.step(' ');
        }
        return observation;
    };
    const start = (await step(' ')).turn;
    lines.length = 0;
    let observation;
    for (const key of keys) observation = await step(key);
    await session.close();
    return { log: lines.map((line) => line.replace(/--More--$/, '')).join(' | '), start, end: observation.turn };
}
const order = (log, ...lines) => {
    let from = 0;
    for (const line of lines) {
        const at = log.indexOf(line, from);
        assert.ok(at >= 0, `${JSON.stringify(line)} after position ${from} of: ${log}`);
        from = at + line.length;
    }
};

test('monster_action and monster_attack_hero: a listener takes a turn and skips an attack; "after" follows NetHack\'s turn', async () => {
    const { log } = await play('sm.m.m.m.');
    order(log, 'The gnat swarm hums.', 'The gnat swarm holds back (attack 1).', '(after: gnat swarm)');
    assert.match(log, /The gnat swarm (bites|misses)!/);   // its next attack is NetHack's
    assert.doesNotMatch(log, /not a module monster/);
});

test('chat: a listener speaks in NetHack\'s place, and the chat takes the turn', async () => {
    const { log, start, end } = await play('s#chat\nl');
    assert.match(log, /The gnat swarm buzzes a greeting\.$/);
    assert.equal(end, start + 1);
});

test('monster_killed: killed by the hero', async () => {
    const { log } = await play('sFlFlFlFlFlFl');
    assert.match(log, /You kill the gnat swarm!.*\(killed, hero: gnat swarm\)/);
});

test('monster_killed: killed by another monster, the kitten; the kitten never reaches monster_action', async () => {
    const { log } = await play('sm.m.m.m.m.', { pet: true });
    assert.match(log, /The gnat swarm is killed!.*\(killed, other: gnat swarm\)/);
    assert.doesNotMatch(log, /not a module monster/);
});

test('pickup: the stack picked up and how many', async () => {
    const { log } = await play('dd,');
    assert.match(log, /d - an uncursed food ration\. +\(picked up 1 food ration\)$/);
});

test('the monster table: a module type is an element of it (mon->data - mons), and close() leaves NetHack\'s own and the terminator', async () => {
    const terminator = mons[NUMMONS];
    const { session } = await createSession(config(false));
    assert.equal(mons.length, NUMMONS + 2);
    assert.deepEqual([mons[NUMMONS].__arr === mons, mons[NUMMONS].__idx], [true, NUMMONS]);
    assert.deepEqual([mons.at(-1) === terminator, terminator.__idx], [true, NUMMONS + 1]);
    await session.close();
    assert.equal(mons.length, NUMMONS + 1);
    assert.deepEqual([mons[NUMMONS] === terminator, terminator.__idx], [true, NUMMONS]);
});
