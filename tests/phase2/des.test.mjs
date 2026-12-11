// api.des.* outside build(api) (phase2/extensions/API.md section 4): with map origin (0, 0),
// the live level's flags untouched, no special-level coder left behind, and the trap drawn at
// once with no random number beyond NetHack's des.trap's own. Played through the adapter with
// tests/phase2/fixtures/destest, which makes a hole at runtime when the hero searches and
// cancels the search, so the step's random numbers are the hole's alone: maketrap() ->
// hole_destination() (trap.c) goes one level deeper while !rn2(4).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createSession } from '../../phase2-adapter.mjs';
import { gc, svl } from '../../js/nh/decl.js';

const example = JSON.parse(readFileSync(new URL('../../phase2/example/session.json', import.meta.url), 'utf8'));
const fixture = new URL('./fixtures/destest/', import.meta.url);

test('api.des.trap at runtime: drawn, only des.trap\'s random numbers, no coder, level flags kept', async () => {
    const files = Object.fromEntries(readdirSync(fixture).map((name) => [name, readFileSync(new URL(name, fixture), 'utf8')]));
    const base = example.segments[0].config;
    const nethackrc = base.nethackrc.replace('mods:none', 'mods:destest').replace(/\n?$/, '\n') + 'OPTIONS=pettype:none\n';   // no pet on the hole
    const { session } = await createSession({ ...base, nethackrc, jsModules: [{ id: 'destest', entry: 'index.mjs', files }] });
    await session.step(' ');   // the intro's --More--
    const flags = JSON.stringify(svl.level.flags);
    const observation = await session.step('s');
    const top = observation.screen.cells[0].map((cell) => cell.ch).join('').trim();
    const [, x, y] = /^A hole opens at (\d+),(\d+)\.$/.exec(top) ?? [];
    assert.ok(x, `no hole was made: ${top}`);
    assert.equal(observation.screen.cells[Number(y) + 1][Number(x) - 1].ch, '^');   // map column x is screen column x - 1
    const draws = observation.rng.map((call) => /^rn2\(4\)=(\d)$/.exec(call)?.[1]);
    assert.ok(draws.length && draws.slice(0, -1).every((d) => d === '0') && draws.at(-1) !== undefined, observation.rng.join(' '));
    assert.equal(gc.coder, null);
    assert.equal(JSON.stringify(svl.level.flags), flags);
    await session.close();
});
