#!/usr/bin/env node
// tools/livesnap/levels-check.mjs: the import's other-level path (a level the import writes to its
// level file, import.js step 3), until the export writes levels other than the current one. A
// 'deep' fuzz recipe level-teleports away from level 1 at its first command; this splices two
// exports of that game: level 1's part from boundary A (the command boundary before the teleport;
// the pets that follow the hero are dropped from it), the rest from boundary B (the next one, on
// the other level). Then the original and the import of the spliced record both teleport back to
// level 1 and play on with the same keys; their screens and PRNG calls are compared.
//   node tools/livesnap/levels-check.mjs SEED [KEYS]
import { gen } from '../fuzz/gen.mjs';
const adapter = await import('../../phase2-adapter.mjs');
const { exportRecord } = await import('../../js/phase2/livesnap/export.js');
const { freshStream } = await import('../../js/phase2/livesnap/state.js');
const seed = Number(process.argv[2] ?? 1);
const tail = process.argv[3] ?? '\x161\r' + 'ssss' + 'hjkl'.repeat(5) + 'ssssssssss';
const segment = gen('deep', seed).segments[0];
const config = { seed: segment.seed, datetime: segment.datetime, tzOffset: 0, nethackrc: segment.nethackrc };
const keys = [...segment.moves.replace(/\r/g, '\n')];
const exportNow = async (session) => { session.game.livesnap = { gameId: 'game:x', seed: config.seed, luaStream: freshStream(config.seed) }; return structuredClone(await exportRecord(session.game)); };
let { session, observation } = await adapter.createSession(config);
let at = 0;
for (; at < 5; at++) observation = await session.step(keys[at]);
if (observation.phase !== 'command') throw new Error(`A: phase ${observation.phase}`);
const A = await exportNow(session);
for (; at < 9 || observation.phase !== 'command'; at++) observation = await session.step(keys[at]);
const B = await exportNow(session);
const levelA = A.game.parts['level:1'];
if (!levelA || B.game.manifest.currentLevel === 'level:1') throw new Error('no level change');
// the monsters that left level 1 with the hero (and what they carry) are B's
const inB = new Set(Object.values(B.game.parts).flatMap((p) => Object.keys(p.entities?.monsters ?? {}).concat(Object.keys(p.entities?.objects ?? {}))));
const moved = Object.keys(levelA.entities.monsters ?? {}).filter((id) => inB.has(id));
for (const id of moved) delete levelA.entities.monsters[id];
for (const id of Object.keys(levelA.entities.objects ?? {})) if (inB.has(id)) delete levelA.entities.objects[id];
if (levelA.ordering?.monsters) levelA.ordering.monsters = levelA.ordering.monsters.filter((id) => !moved.includes(id));
B.game.parts['level:1'] = levelA;
B.game.manifest.levels.push(A.game.manifest.levels[0]);
B.game.parts.global.dungeon.generatedLevels['level:1'].partExists = true;
console.log(`A at key 5 (moves ${A.game.manifest.checkpoint.moves}), B at key ${at} on ${B.game.manifest.currentLevel} (moves ${B.game.manifest.checkpoint.moves}); followers moved: ${moved.join(' ') || 'none'}`);
const more = [...tail.replace(/\r/g, '\n')];
const play = async (s) => { const out = []; for (const k of more) { const o = await s.step(k); out.push({ k, rng: o.rng, text: o.screen.cells.map((r) => r.map((c) => c.ch).join('')), phase: o.phase }); } return out; };
const original = await play(session);
await session.close();
const opened = await adapter.importLivesnap(B, B.config);
console.log('import:', opened.observation.phase, opened.observation.rng.length, 'calls');
const imported = await play(opened.session);
await opened.session.close();
for (let i = 0; i < more.length; i++) {
    const a = original[i], b = imported[i];
    const rd = a.rng.findIndex((c, j) => c !== b.rng[j]);
    const sd = a.text.findIndex((row, r) => row !== b.text[r]);
    if (rd >= 0 || a.rng.length !== b.rng.length || sd >= 0) {
        console.log(`differs at key ${i} (${JSON.stringify(a.k)}): rng ${a.rng.length} vs ${b.rng.length}, first at ${rd}: ${a.rng[rd]} | ${b.rng[rd]}`);
        if (sd >= 0) console.log(`  row ${sd} original: ${a.text[sd].trimEnd()}\n  row ${sd} imported: ${b.text[sd].trimEnd()}`);
        process.exit(1);
    }
}
console.log(`continuation: ${more.length} keys equal; last status: ${original.at(-1).text[23].trim()}`);
