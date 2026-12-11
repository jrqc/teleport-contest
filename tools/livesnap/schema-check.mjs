#!/usr/bin/env node
// tools/livesnap/schema-check.mjs: exports many games and checks each record as the judge
// validates an export (tools/livesnap/schema.mjs: the envelope, livesnap.schema.json, entity
// references). export-check.mjs compares only the kit's two records; a value those two never
// hold (a field's range, an enum member, a reference) shows up here.
//
// Each case plays a recipe in this process (tools/fuzz/gen.mjs kinds, or 'quendor': the kit's
// extension game to its arrival in the branch, then gen's play, as tools/undo/fuzz.mjs makes
// it; 'quendor-levels': arriving on each of its levels in turn) and exports at the first
// command boundary after every --every keys, and at the end of each segment. Problems are
// grouped by path with ids and indices replaced, so one cause is one line.
//
// Usage: node tools/livesnap/schema-check.mjs [--n 10] [--seed 1] [--every 150]
//                                             [--kinds play,deep,special,saves,bones,meta,quendor,quendor-levels]
// Exit status 1 when any record fails.
import { gen, play, rng } from '../fuzz/gen.mjs';
import { InMemoryStorage } from '../../js/storage.js';
import { example, withModuleFiles } from './lib.mjs';
import { checkRecord } from './schema.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const n = Number(option('--n', 10)), first = Number(option('--seed', 1)), every = Number(option('--every', 150));
const kinds = option('--kinds', 'play,deep,special,saves,bones,meta,quendor,quendor-levels').split(',');

/**
 * The 'quendor' recipe of tools/undo/fuzz.mjs: the kit's extension game to its ^T arrival, then
 * gen's play. 'quendor-levels': the kit's level menu choice (F, its last level) replaced by
 * B..F by seed, so the games arrive on each of the branch's five levels in turn.
 */
function quendorRecipe(seed, everyLevel = false) {
    const kit = example.segments[2];
    let keys = kit.keys.join('');
    if (everyLevel) keys = keys.replace('>F', `>${'BCDEF'[seed % 5]}`);
    const r = rng(seed * 104729 + 3);
    return { segments: [{ ...kit.config, moves: keys.slice(0, keys.indexOf('\x14') + 1) + play(r, 100 + r.int(300), { meta: 2 }) }] };
}
const launch = (segment) => withModuleFiles({ seed: segment.seed, datetime: segment.datetime, tzOffset: segment.tzOffset ?? 0,
    nethackrc: segment.nethackrc, ...(segment.configfile_path ? { configfile_path: segment.configfile_path } : {}),
    ...(segment.jsModules ? { jsModules: segment.jsModules } : {}) });
/** A problem's path with entity ids, level ids and array indices replaced: the same cause in two games reads the same. */
const shape = (at) => at.replace(/(object|monster|level|trap|timer|light|engraving|region|stair|worm)[:\w.-]*/g, '$1:*').replace(/\/\d+(?=\/|$| )/g, '/#');

const adapter = await import('../../phase2-adapter.mjs');
const groups = new Map();
let exports = 0, failed = 0, refused = 0;
for (const kind of kinds) {
    for (let seed = first; seed < first + n; seed++) {
        const recipe = kind.startsWith('quendor') ? quendorRecipe(seed, kind === 'quendor-levels') : gen(kind, seed);
        const storage = new InMemoryStorage();
        let caseFailures = 0;
        for (const [index, segment] of recipe.segments.entries()) {
            const { session } = await adapter.createSession(launch(segment), { storage });
            const keys = [...segment.moves.replace(/\r/g, '\n')];
            let observation = null;
            const check = async (step) => {
                let record;
                try { record = await session.exportLivesnap(); } catch (error) { refused++; console.log(`${kind} ${seed} segment ${index + 1} key ${step}: export refused: ${error.message.split('\n')[0]}`); return; }
                exports++;
                const problems = checkRecord(JSON.parse(JSON.stringify(record)));
                if (!problems.length) return;
                failed++; caseFailures++;
                for (const { at, why } of problems) {
                    const key = `${shape(at)}  ${why.replace(/\d+/g, '#')}`;
                    const group = groups.get(key) ?? groups.set(key, { count: 0, example: `${kind} ${seed} segment ${index + 1} key ${step}: ${at} ${why}` }).get(key);
                    group.count++;
                }
            };
            let due = false;   // a multiple of --every passed, and no boundary since
            for (const [step, key] of keys.entries()) {
                if (observation?.phase === 'terminal') break;
                try { observation = await session.step(key); } catch (error) { console.log(`${kind} ${seed}: step ${step} threw ${error.message}`); break; }
                if ((step + 1) % every === 0) due = true;
                if (due && observation.phase === 'command' && step + 1 < keys.length) { due = false; await check(step + 1); }
            }
            if (observation?.phase === 'command') await check(keys.length);
            await session.close();
        }
        console.log(`${kind} ${seed}: ${caseFailures ? `${caseFailures} records fail` : 'pass'}`);
    }
}
console.log(`\n${exports} records checked, ${failed} fail, ${refused} exports refused`);
for (const [key, { count, example: where }] of [...groups].sort((a, b) => b[1].count - a[1].count)) console.log(`${String(count).padStart(5)}  ${key}\n       e.g. ${where}`);
process.exitCode = failed ? 1 : 0;
