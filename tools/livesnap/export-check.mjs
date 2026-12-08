#!/usr/bin/env node
// tools/livesnap/export-check.mjs: the example's segment 1 played to its export checkpoint, then
// exported and compared with the kit's base.livesnap.json, part by part and field by field.
//   node tools/livesnap/export-check.mjs [--show N]
import { playSegment, kitRecord, differences } from './lib.mjs';
import { expand } from '../../js/phase2/livesnap/schema.js';

const show = Number(process.argv[process.argv.indexOf('--show') + 1] || 40);
const session = await playSegment(1);
const { parts } = await import('../../js/phase2/livesnap/export.js');
const { freshStream } = await import('../../js/phase2/livesnap/state.js');
const reference = kitRecord('base.livesnap.json');
const state = { gameId: reference.game.manifest.gameId, seed: reference.config.seed, luaStream: freshStream(reference.config.seed) };
const ours = await parts(state);
let total = 0;
for (const [part, record] of Object.entries(ours)) {
    // compared as the judge compares: defaults expanded (FIELDS.md section 0)
    const kind = part === 'global' ? 'globalDocument' : part === 'presentation' ? 'presentationDocument' : 'levelDocument';
    const theirs = expand(kind, reference.game.parts[part]);
    const mine = expand(kind, record);
    for (const section of Object.keys(theirs)) {
        if (!(section in record)) { console.log(`${part}/${section}: not written yet`); continue; }
        const d = differences(mine[section], theirs[section], `${part}/${section}`);
        total += d.length;
        for (const [path, a, b] of d.slice(0, show)) console.log(path, JSON.stringify(a)?.slice(0, 100), '| reference', JSON.stringify(b)?.slice(0, 100));
    }
}
console.log(`${total} differences`);
await session.close();
