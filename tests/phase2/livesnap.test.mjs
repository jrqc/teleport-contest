// Livesnap records as the judge validates them (tools/livesnap/schema.mjs), and two kinds of
// record the kit's examples do not hold: an object and a monster migrating between levels
// (FIELDS.md 6 and 7, placement "migrating"). Each is exported, checked, imported, and the
// original and the imported game then play on to the migration's arrival with equal screens
// and random numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSession, importLivesnap } from '../../phase2-adapter.mjs';
import { InMemoryStorage } from '../../js/storage.js';
import { checkRecord } from '../../tools/livesnap/schema.mjs';
import { gen } from '../../tools/fuzz/gen.mjs';

const kitRecord = (name) => JSON.parse(readFileSync(new URL(`../../phase2/example/${name}`, import.meta.url), 'utf8'));

test('the kit records pass the checks the judge makes of an export', () => {
    assert.deepEqual(checkRecord(kitRecord('base.livesnap.json')), []);
    assert.deepEqual(checkRecord(kitRecord('quendor.livesnap.json')), []);
});

/**
 * Plays `keys` from `config` to the first command boundary at or after key `stop`, exports there
 * and plays on with `then`; then imports the record into a new session and plays `then` there:
 * both must show the same. Returns the record. `before`: launches played first on the same
 * storage (earlier segments of the game). One session at a time: the engine's state is the
 * module graph's, as under the judge, which runs sessions one after another.
 */
async function roundTrip({ config, keys, stop, then, before = [] }) {
    const storage = new InMemoryStorage();
    for (const earlier of before) {
        const { session } = await createSession(earlier.config, { storage });
        for (const key of earlier.keys) if ((await session.step(key)).phase === 'terminal') break;
        await session.close();
    }
    const { session } = await createSession(config, { storage });
    let observation, at = 0;
    for (; at < keys.length && (at < stop || observation.phase !== 'command'); at++) observation = await session.step(keys[at]);
    assert.equal(observation.phase, 'command');
    const record = JSON.parse(JSON.stringify(await session.exportLivesnap()));
    assert.deepEqual(checkRecord(record), []);
    const original = [];
    for (const key of then) original.push(await session.step(key));
    await session.close();
    const imported = await importLivesnap(structuredClone(record), config, { storage: new InMemoryStorage() });
    assert.deepEqual(imported.observation.screen, observation.screen);
    for (const [i, key] of then.entries()) {
        const step = await imported.session.step(key);
        assert.deepEqual(step.screen, original[i].screen, `screen after ${JSON.stringify(key)}`);
        assert.deepEqual(step.rng, original[i].rng, `random numbers after ${JSON.stringify(key)}`);
    }
    await imported.session.close();
    return record;
}

const DEBUG_VALKYRIE = 'OPTIONS=name:Mira,role:Valkyrie,race:dwarf,gender:female,align:lawful\n'
    + 'OPTIONS=suppress_alert:3.4.3\nOPTIONS=playmode:debug,!tutorial,!autopickup\n';

test('an object that fell down the stairs: migrating, then arriving below', async () => {
    // ^T onto the down stairs, drop the spear, the dagger and the food: each falls with chance 1/3
    const config = { seed: 5, datetime: '20100608202900', tzOffset: -540, nethackrc: DEBUG_VALKYRIE };
    const record = await roundTrip({ config, keys: [...' \x06\x14 \x1b>.dadbdd\x1b\x1b'], stop: 15, then: [...'>sssss'] });
    const migrating = Object.values(record.game.parts.global.entities.objects).filter((o) => o.placement.kind === 'migrating');
    assert.deepEqual(migrating.map((o) => o.placement), [{ kind: 'migrating',
        destination: { levelId: 'level:2', dungeon: 'The Dungeons of Doom', depth: 2, ledger: 2 },
        migrationOrigin: { levelId: 'level:1', dungeon: 'The Dungeons of Doom', depth: 1, ledger: 1 }, arrival: 'up stairs' }]);
    assert.deepEqual(record.game.parts.global.ordering.migratingObjects, migrating.map((o) => o.id));
});

test('a monster migrating through a magic portal, then arriving when the hero comes', async () => {
    // a fuzz game (tools/fuzz/gen.mjs special 10): after 80 keys of its second segment a vampire
    // lord is on its way from Gehennom's level 50 to level 43; the hero then level-teleports there
    const [first, second] = gen('special', 10).segments;
    const launch = (s) => ({ seed: s.seed, datetime: s.datetime, tzOffset: s.tzOffset ?? 0, nethackrc: s.nethackrc });
    const keys = [...second.moves.replace(/\r/g, '\n')];
    const record = await roundTrip({ config: launch(second), keys, stop: 80, then: [...'\x1b\x1b\x1643\n\x1bsssss'],
        before: [{ config: launch(first), keys: [...first.moves.replace(/\r/g, '\n')] }] });
    const [monster] = Object.values(record.game.parts.global.entities.monsters).filter((m) => m.placement === 'migrating');
    assert.deepEqual({ destination: monster.destinationLevel, arrival: monster.arrivalMode, from: monster.originLevel.levelId,
        deeper: monster.arrivingFromDeeperLevel, heroAt: monster.believedHeroPosition, track: monster.track },
    { destination: 'level:43', arrival: 'magic portal', from: 'level:50', deeper: true, heroAt: [0, 0], track: undefined });
});
