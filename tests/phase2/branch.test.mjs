// tests/phase2/branch.test.mjs: the operations on a module's branch in place of Sokoban
// (phase2/extensions/API.md section 5: api.teleport() with no square, api.map.setTerrain,
// api.markPrize, api.sendObject, api.transfer; c-patches 019 and 022; the pick_lock and
// door_message hooks on a door, c-patches 021 and 023), played
// through the adapter with the module tests/phase2/fixtures/branchtest. The game is the kit's
// Quendor game with that module instead;
// the hero level-teleports to the branch's lower level, landing on its one arrival square, and
// each search there runs the module's next step, which prints what it saw.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createSession } from '../../phase2-adapter.mjs';
import { ARRIVAL, DOOR } from './fixtures/branchtest/index.mjs';

const example = JSON.parse(readFileSync(new URL('../../phase2/example/session.json', import.meta.url), 'utf8'));
const fixture = new URL('./fixtures/branchtest/', import.meta.url);
const game = example.segments[2];

function config() {
    const files = Object.fromEntries(readdirSync(fixture).map((name) => [name, readFileSync(new URL(name, fixture), 'utf8')]));
    const nethackrc = game.config.nethackrc.replace('mods:quendor', 'mods:branchtest');
    return { ...game.config, nethackrc, jsModules: [{ id: 'branchtest', entry: 'index.mjs', files }] };
}

// character creation as the kit's game answers it, then ^V to the menu's lower branch level
const CREATION = game.keys.slice(0, 6);
const TO_LOWER_LEVEL = '\x16?\n>C';
const SEARCH = 's';

/**
 * Plays the keys after arriving on the lower level, a space for each --More--. Returns every top
 * line shown after the arrival, the hero's square on the last screen (null if not shown), and
 * that screen's rows.
 */
async function play(keys) {
    const { session } = await createSession(config());
    for (const key of CREATION) await session.step(key);
    const lines = [];
    const rows = (observation) => observation.screen.cells.map((row) => row.map((cell) => cell.ch).join(''));
    let observation;
    const step = async (key) => {
        observation = await session.step(key);
        for (;;) {
            const top = rows(observation)[0].trim();
            if (top && lines.at(-1) !== top) lines.push(top);
            if (observation.phase !== 'prompt' || !top.endsWith('--More--')) break;
            observation = await session.step(' ');
        }
    };
    for (const key of TO_LOWER_LEVEL) await step(key);
    lines.length = 0;
    for (const key of keys) await step(key);
    await session.close();
    const screen = rows(observation);
    const heroRow = screen.findIndex((row, i) => i > 0 && i < 22 && row.includes('@'));
    const hero = heroRow < 0 ? null : { x: screen[heroRow].indexOf('@') + 1, y: heroRow - 1 };
    return { log: lines.join(' | '), hero, screen };
}

test('api.teleport(): the hero lands on the level\'s arrival square', async () => {
    const { log, hero } = await play(`ll${SEARCH}`);
    assert.match(log, new RegExp(`\\(teleport true to ${ARRIVAL.x},${ARRIVAL.y}\\)`));
    assert.deepEqual(hero, ARRIVAL);
});

test('api.map.setTerrain: moat, pool and floor in a wall; unchanged, the stairs and lava refused', async () => {
    const { log, screen } = await play(SEARCH.repeat(2));
    assert.match(log, /\(terrain true true true false false TypeError\)/);
    assert.equal(screen[1 + 3].slice(5, 7), '◆◆');   // x 6 and 7 of row y 3: water (DECgraphics)
    assert.equal(screen[1 + 2][0], '·');            // x 1 of row y 2, the west wall
});

test('api.markPrize: one prize; once it is picked up, the achievement leaves no prize to mark', async () => {
    const { log } = await play(`${SEARCH.repeat(3)},,\n${SEARCH}`);
    assert.match(log, /\(prize true false\)/);
    assert.match(log, /\(prize again false\)/);
    // the achievement in the chronicle names the branch (patch 007)
    const { screen } = await play(`${SEARCH.repeat(3)},,\n#chronicle\n`);
    assert.ok(screen.some((row) => /^ +\d+: acquired the tin opener of Testland +$/.test(row)), screen.join('\n'));
});

test('api.sendObject: the whistle leaves the level and lies on the upper one when the hero arrives', async () => {
    const steps = SEARCH.repeat(5);
    const { log } = await play(`${steps}\x16?\n>B${SEARCH}`);
    assert.match(log, /\(sent true 0 false false false TypeError\)/);
    assert.match(log, /\(whistles \d+,\d+\)/);
});

test('pick_lock on a door: autounlock\'s key, refused once with no time passing, then unlocking it', async () => {
    // b to the key beside the door, pick it up, then walk into the locked door ("This door is
    // locked." and autounlock's "Unlock it with your skeleton key?", y) twice
    const refused = await play('b,hy');
    assert.match(refused.log, new RegExp(`\\(pick_lock door with skeleton key at ${DOOR.x},${DOOR.y}: no\\)`));
    const { log, screen } = await play('b,hyhy');
    assert.match(log, /: go\)/);
    assert.match(log, /You succeed in unlocking the door\./);
    assert.equal(screen[1 + DOOR.y][DOOR.x - 1], '+');   // still closed, now unlocked
});

test('door_message: a door line reworded, told its square, level, command and action; the others kept', async () => {
    const { log } = await play('b,hyhy');
    assert.match(log, new RegExp(`\\(door open is_locked at ${DOOR.x},${DOOR.y} on test-low: This door is locked\\.\\)`));
    // NetHack's own line nowhere: not at the start of a top line, nor after another message
    assert.doesNotMatch(log, /(^| \| |  )This door is locked\./);
    assert.match(log, /\(door lock unlocked\)(--More-- \| |  )You succeed in unlocking the door\./);
});

/** The dungeon level the status line of `screen` shows. */
const depth = (screen) => Number(/Dlvl:(\d+)/.exec(screen[23])[1]);

test('api.transfer: refusals, then to the upper level beside the wall square asked for, and its message', async () => {
    const lower = depth((await play('')).screen);
    const { log, hero, screen } = await play(SEARCH.repeat(6));
    assert.match(log, /\(transfer TypeError TypeError TypeError TypeError true false\)/);
    assert.match(log, /You climb into the upper room\./);
    assert.equal(depth(screen), lower - 1);
    assert.equal(hero.x, 2, screen.join('\n'));   // the nearest floor to the wall at 1,2
    assert.ok(Math.abs(hero.y - 2) <= 1, screen.join('\n'));
});

test('api.transfer to a free floor square: the hero lands on it', async () => {
    // after the first transfer, ^V back to the lower level (a space for the window of what lies
    // on the arrival square) and its seventh search
    const lower = depth((await play('')).screen);
    const { hero, screen } = await play(`${SEARCH.repeat(6)}${TO_LOWER_LEVEL} ${SEARCH}`);
    assert.equal(depth(screen), lower - 1);
    assert.deepEqual(hero, { x: 5, y: 2 }, screen.join('\n'));
});
