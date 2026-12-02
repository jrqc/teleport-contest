// phase2-adapter.mjs against the kit's only reference trace, phase2/example/session.json.
// Its first game sets `mods:none`, an extension option this build does not have yet, so the
// rc is run without it (nothing else in that game depends on it): the observations must equal
// the kit's reference cells (DEC graphics, colours, cursor), RNG calls and phases.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSession } from '../../phase2-adapter.mjs';

const ex = JSON.parse(readFileSync(new URL('../../phase2/example/session.json', import.meta.url), 'utf8'));

test('example game 1: screens, RNG and phases match the reference', async () => {
    const seg = ex.segments[0];
    const config = { ...seg.config, nethackrc: seg.config.nethackrc.replace(',mods:none', '') };
    const { session, observation } = await createSession(config);
    const obs = [observation];
    for (const k of seg.keys) obs.push(await session.step(k));
    await session.close();
    const screens = obs.flatMap((o) => [...o.animationFrames, o.screen]);
    assert.deepEqual(screens, ex.reference.screens.slice(0, screens.length));
    const rng = obs.flatMap((o) => o.rng);
    assert.deepEqual(rng, ex.reference.rng.slice(0, rng.length));
    assert.equal(rng.length, 2845);
    // the intro's --More-- is a prompt; then every key is a one-key command
    assert.deepEqual(obs.map((o) => o.phase), ['prompt', ...seg.keys.map(() => 'command')]);
});

test('a session after close starts clean; steps after close are terminal', async () => {
    const seg = ex.segments[0];
    const config = { ...seg.config, nethackrc: seg.config.nethackrc.replace(',mods:none', '') };
    const a = await createSession(config);
    await a.session.step(' ');
    await a.session.close();
    assert.equal((await a.session.step('.')).phase, 'terminal');
    const b = await createSession(config);
    assert.deepEqual(b.observation.screen, ex.reference.screens[0]);
    assert.equal(b.observation.rng.length, a.observation.rng.length);
    await b.session.close();
});
