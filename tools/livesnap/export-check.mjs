#!/usr/bin/env node
// tools/livesnap/export-check.mjs: one of the example's games played to its export checkpoint, then
// exported and compared with the kit's record of it, part by part and field by field: segment 1
// with base.livesnap.json, segment 3 (Quendor) with quendor.livesnap.json.
//   node tools/livesnap/export-check.mjs [--segment 1|3] [--show N]
import { example, playSegment, kitRecord, differences } from './lib.mjs';
import { withDefaults } from '../../js/adapter/livesnap/schema.js';

const arg = (name, fallback) => (process.argv.includes(name) ? Number(process.argv[process.argv.indexOf(name) + 1]) : fallback);
const show = arg('--show', 40);
const segment = arg('--segment', 1);
const session = await playSegment(segment);
const { exportRecord } = await import('../../js/adapter/livesnap/export.js');
const { freshStream } = await import('../../js/adapter/livesnap/state.js');
// the record the next segment loads is the one the reference exported here
const reference = kitRecord(example.segments[segment].load.record);
session.game.livesnap = { gameId: reference.game.manifest.gameId, seed: reference.config.seed, luaStream: freshStream(reference.config.seed) };
const ours = (await exportRecord(session.game)).game.parts;
let total = 0;
for (const [part, record] of Object.entries(ours)) {
    // compared as the judge compares: defaults expanded (FIELDS.md section 0)
    const kind = part === 'global' ? 'globalDocument' : part === 'presentation' ? 'presentationDocument' : 'levelDocument';
    const theirs = withDefaults(kind, reference.game.parts[part]);
    const mine = withDefaults(kind, record);
    for (const section of Object.keys(theirs)) {
        if (!(section in mine)) { console.log(`${part}/${section}: not written yet`); continue; }
        const d = differences(mine[section], theirs[section], `${part}/${section}`);
        total += d.length;
        for (const [path, a, b] of d.slice(0, show)) console.log(path, JSON.stringify(a)?.slice(0, 100), '| reference', JSON.stringify(b)?.slice(0, 100));
    }
}
console.log(`${total} differences`);
await session.close();
