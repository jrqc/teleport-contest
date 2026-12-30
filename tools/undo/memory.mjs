#!/usr/bin/env node
// tools/undo/memory.mjs: how much memory the undo history takes (phase2/UNDO.md "The 10
// performance points": peak resident memory and its growth are limited; the judge's worker
// has a 768 MiB V8 heap and a 1 GiB RSS limit, phase2/README.md).
//
// Plays a recorded session's first segment at historyLimit N, then a judge-like workload
// (N ^R moves, a counted ^Z back to the start, #redo N), sampling the heap and RSS after
// every key. Then it measures what the history's points hold, by dropping each part of every
// point but the current one and collecting garbage: the observation screens, the Lua heap
// copies (array buffers, outside the V8 heap), the statics lists, and the copy lists with the
// copies only they hold. With --no-capture the history keeps no state (a baseline): the
// workload stops after the ^R moves, since an undo would have nothing to restore.
//
// Usage: node --expose-gc --max-old-space-size=768 tools/undo/memory.mjs SESSION [--limit 250] [--no-capture]
import { readFileSync } from 'node:fs';

if (typeof gc !== 'function') { console.error('run with node --expose-gc'); process.exit(2); }
const opt = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i >= 0 ? process.argv[i + 1] : d; };
const file = process.argv[2], limit = Number(opt('limit', 250)), noCapture = process.argv.includes('--no-capture');
const { createSession } = await import('../../phase2-adapter.mjs');
if (noCapture) {
    const { History } = await import('../../js/adapter/undo/index.js');
    History.prototype.capture = () => ({ state: null, observation: null });   // nothing to undo to: the workload stops after the ^R moves
}

const MiB = (x) => (x / 2 ** 20).toFixed(1);
const peak = { rss: 0, heap: 0, buffers: 0 };
function sample() {
    const m = process.memoryUsage();
    peak.rss = Math.max(peak.rss, m.rss);
    peak.heap = Math.max(peak.heap, m.heapUsed);
    peak.buffers = Math.max(peak.buffers, m.arrayBuffers);
    return m;
}
function report(what) {
    const m = sample();
    console.log(`${what.padEnd(30)} rss ${MiB(m.rss)}  heap used ${MiB(m.heapUsed)} of ${MiB(m.heapTotal)}  array buffers ${MiB(m.arrayBuffers)}  (peaks: rss ${MiB(peak.rss)}, heap ${MiB(peak.heap)})`);
}
const collected = () => { gc(); gc(); const m = process.memoryUsage(); return m.heapUsed + m.arrayBuffers; };

const segment = JSON.parse(readFileSync(file, 'utf8')).segments[0];
const config = { seed: segment.seed, datetime: segment.datetime, nethackrc: segment.nethackrc, historyLimit: limit };
for (const k of ['tzOffset', 'configfile_path', 'unix_username']) if (segment[k] !== undefined) config[k] = segment[k];
const { session } = await createSession(config);
report('after launch');
let observation, played = 0;
for (const step of segment.steps.slice(1)) {
    observation = await session.step(step.key === '\r' ? '\n' : step.key);
    played++;
    sample();
    if (observation.phase === 'terminal') break;
}
report(`after ${played} keys (${observation.phase})`);
for (let i = 0; i < 4 && observation.phase === 'prompt'; i++) observation = await session.step('\x1b');
if (observation.phase === 'command') {
    const before = process.memoryUsage().rss;
    for (let i = 0; i < limit; i++) { await session.step('\x12'); sample(); }
    report(`after ${limit} ^R`);
    console.log(`  RSS growth over the ^R moves: ${MiB(process.memoryUsage().rss - before)} MiB`);
    if (noCapture) process.exit(0);
    for (const k of `${limit}\x1a`) await session.step(k);
    report(`after ${limit}^Z`);
    for (const k of `#redo ${limit}\n`) await session.step(k);
    report(`after #redo ${limit}`);
}

const history = session.game.history, current = history.points.at(-1), older = history.points.slice(0, -1);
let left = collected();
console.log(`\n${history.points.length} history points; heap and array buffers after GC: ${MiB(left)} MiB`);
if (noCapture) process.exit(0);
function drop(what, f) {
    for (const p of older) f(p);
    const now = collected();
    console.log(`  ${what.padEnd(50)} ${MiB(left - now).padStart(7)} MiB`);
    left = now;
}
drop('observation screens', (p) => { p.observation = null; });
drop('Lua heap copies', (p) => { if (p.state.luaHeap !== current.state.luaHeap) p.state.luaHeap = null; });
drop('statics lists', (p) => { p.state.statics = null; });
const entries = older.reduce((n, p) => n + p.state.copies.length, 0);
drop(`copy lists (${(entries / older.length).toFixed(0)} entries a point) and their copies`, (p) => { p.state.copies = null; p.state.objects = null; });
console.log(`  left: ${MiB(left)} MiB (the engine, the current point and the storage journal)`);
