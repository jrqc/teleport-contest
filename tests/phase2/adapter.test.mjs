// phase2-adapter.mjs against the kit's only reference trace, phase2/example/session.json:
// its first game (an ordinary one, with OPTIONS=mods:none) must equal the kit's reference
// cells (DEC graphics, colours, cursor), RNG calls and phases.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSession } from '../../phase2-adapter.mjs';

const ex = JSON.parse(readFileSync(new URL('../../phase2/example/session.json', import.meta.url), 'utf8'));

test('example game 1: screens, RNG and phases match the reference', async () => {
    const seg = ex.segments[0];
    const { session, observation } = await createSession(seg.config);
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
    const config = seg.config;
    const a = await createSession(config);
    await a.session.step(' ');
    await a.session.close();
    assert.equal((await a.session.step('.')).phase, 'terminal');
    const b = await createSession(config);
    assert.deepEqual(b.observation.screen, ex.reference.screens[0]);
    assert.equal(b.observation.rng.length, a.observation.rng.length);
    await b.session.close();
});

test('the mods option: none, default, an unknown name', async () => {
    const seg = ex.segments[0];
    const rc = (mods) => ({ ...seg.config, nethackrc: seg.config.nethackrc.replace('mods:none', mods) });
    const top = async (config) => {
        const { session, observation } = await createSession(config);
        await session.close();
        return observation.screen.cells.slice(0, 3).map((r) => r.map((c) => c.ch).join('').trimEnd());
    };
    const plain = await top(seg.config);
    assert.deepEqual(await top(rc('mods:NONE')), plain);
    assert.deepEqual(await top(rc('!mods')), plain);
    assert.deepEqual(await top(rc('mods:')), plain);
    // no module is installed: a listed name is an error, reported with the option errors
    const bad = await top(rc('mods:quendor + Foo'));
    assert.ok(bad.some((l) => l.includes("mods: no extension named 'quendor'")), bad.join('\n'));
});
