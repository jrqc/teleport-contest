#!/usr/bin/env node
// tools/undo/timing.mjs: how long the undo history's captures and restores take (phase2/UNDO.md
// "Performance": capture at most 2x the reference, restore at most max(10 ms, 2x reference)).
//
//   node tools/undo/timing.mjs SESSION [--keys N] [--root DIR] [--runs R]
//
// Plays the first N keys (default all) of a recorded session's first segment through the
// adapter, which captures a point at every command boundary; then the judge's kind of workload:
// 30 ^R moves to warm up, 50 timed ones, 20 single ^Z undos, and #redo 20. Prints medians and
// 95th percentiles of the capture and restore times, R runs each in a fresh process (default 3).
// --root DIR times another checkout (its phase2-adapter.mjs and undo history), e.g. an export
// of an earlier commit (git archive REV js phase2-adapter.mjs package.json | tar -x -C DIR).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const option = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : fallback; };
const file = process.argv[2];
const root = path.resolve(option('root', path.join(path.dirname(new URL(import.meta.url).pathname), '../..')));
const quantile = (values, q) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0; };
const summary = (values) => `median ${quantile(values, 0.5).toFixed(2)} p95 ${quantile(values, 0.95).toFixed(2)} ms (${values.length})`;

if (!process.argv.includes('--child')) {
    const runs = Number(option('runs', 3));
    const results = [];
    for (let run = 0; run < runs; run++) {
        const output = execFileSync(process.execPath, [...process.argv.slice(1), '--child'], { encoding: 'utf8', maxBuffer: 1 << 26 });
        results.push(JSON.parse(output));
    }
    const pooled = (name) => results.flatMap((result) => result[name]);
    console.log(`${path.basename(file)}, ${results[0].keys} keys, ${runs} runs, root ${root}`);
    console.log(`  capture while playing  ${summary(pooled('play'))}`);
    console.log(`  capture on ^R moves    ${summary(pooled('repeat'))}`);
    console.log(`  restore on ^Z          ${summary(pooled('undo'))}`);
    console.log(`  restore on #redo 20    ${summary(pooled('redo'))}`);
    process.exit(0);
}

const historyModule = ['js/adapter/undo/index.js', 'js/adapter/history.js'].map((name) => path.join(root, name)).find(existsSync);
const { History } = await import(pathToFileURL(historyModule).href);
const { createSession } = await import(pathToFileURL(path.join(root, 'phase2-adapter.mjs')).href);
let sink = [];
const timed = (method) => {
    const original = History.prototype[method];
    History.prototype[method] = function (...args) {
        const start = performance.now();
        const result = original.apply(this, args);
        sink.push(performance.now() - start);
        return result;
    };
};
timed('capture');
timed('restore');

const segment = JSON.parse(readFileSync(file, 'utf8')).segments[0];
const config = { seed: segment.seed, datetime: segment.datetime, nethackrc: segment.nethackrc };
for (const name of ['tzOffset', 'configfile_path', 'unix_username']) if (segment[name] !== undefined) config[name] = segment[name];
const keys = segment.steps.slice(1).map((step) => (step.key === '\r' ? '\n' : step.key)).slice(0, Number(option('keys', Infinity)));
const { session } = await createSession(config);
const result = { keys: keys.length };
const measure = async (name, keysToPlay) => {
    sink = [];
    let observation;
    for (const key of keysToPlay) observation = await session.step(key);
    result[name] = sink;
    return observation;
};
let observation = await measure('play', keys);
for (let i = 0; i < 4 && observation.phase === 'prompt'; i++) observation = await session.step('\x1b');
if (observation.phase !== 'command') throw new Error(`the session ends in phase ${observation.phase}, not at a command boundary`);
await measure('warmup', '\x12'.repeat(30));
await measure('repeat', '\x12'.repeat(50));
await measure('undo', '\x1a'.repeat(20));
await measure('redo', '#redo 20\n');
await session.close();
process.stdout.write(JSON.stringify(result));
