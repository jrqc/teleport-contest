#!/usr/bin/env node
// tools/p2/example-check.mjs: one game of the kit example (phase2/example/session.json)
// through phase2-adapter.mjs, against the reference trace.
//
//   node tools/p2/example-check.mjs [--segment N] [--show K] [--rng-from I]
//
// The reference is one list of screens (animation frames, then the settled screen, per
// observation) and one list of RNG calls for all four segments together, and segments 2 and 4
// are Livesnap imports. A game that starts from a launch config (segment 1 or 3, the default)
// is aligned by its own start: its RNG at the place where the reference has its first 40
// calls (of several, the one that stays equal longest), its screens at the first reference screen equal to its first (compared as the judge
// compares them: a row's text from "Version" onward is ignored). Then it reports how
// far both stay equal, and the first difference (--show K: K RNG calls of context, and the
// screens' differing rows; --rng-from I aligns the RNG at reference call I instead, for a game
// that differs within its first 40 calls). Modules given as { source } are read as the kit's runner reads
// them: module.json and the .mjs files of the directory.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const option = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : fallback; };
const segmentNumber = Number(option('segment', 3));
const show = Number(option('show', 6));
const example = JSON.parse(readFileSync(path.join(ROOT, 'phase2/example/session.json'), 'utf8'));
const segment = example.segments[segmentNumber - 1];
if (!segment?.config) { console.error(`segment ${segmentNumber} has no launch config (it is an import)`); process.exit(2); }

function moduleTree(record) {
    if (record.files) return record;
    const dir = path.join(ROOT, 'phase2', record.source);
    const files = {};
    const walk = (sub) => {
        for (const name of readdirSync(path.join(dir, sub)).sort()) {
            const rel = sub ? `${sub}/${name}` : name;
            if (statSync(path.join(dir, rel)).isDirectory()) walk(rel);
            else if (name.endsWith('.mjs') || rel === 'module.json') files[rel] = readFileSync(path.join(dir, rel), 'utf8');
        }
    };
    walk('');
    return { id: record.id, entry: record.entry, files };
}

// the judge's screen comparison (phase2/README.md: a row's text from "Version" onward is
// ignored, as phase2/run-example.mjs screensEqual does): the version banners differ by build
function versionColumn(cells) {
    const text = cells.map((cell) => cell.ch).join('');
    const match = /Version\s+\d+\.\d+\.\d+/.exec(text);
    return match ? [...text.slice(0, match.index)].length : -1;
}
function screensEqual(ours, theirs) {
    if (isDeepStrictEqual(ours, theirs)) return true;
    if (!theirs || !isDeepStrictEqual(ours.cursor, theirs.cursor)) return false;
    return ours.cells.every((row, r) => {
        if (isDeepStrictEqual(row, theirs.cells[r])) return true;
        const col = versionColumn(row);
        return col >= 0 && versionColumn(theirs.cells[r]) === col && isDeepStrictEqual(row.slice(0, col), theirs.cells[r].slice(0, col));
    });
}

const config = { ...segment.config };
if (config.jsModules) config.jsModules = config.jsModules.map(moduleTree);
const { createSession } = await import('../../phase2-adapter.mjs');
const started = Date.now();
const observations = [];
let error = null;
try {
    const { session, observation } = await createSession(config);
    observations.push(observation);
    for (const key of segment.keys) observations.push(await session.step(key));
    await session.close();
} catch (e) { error = e; }
const ms = Date.now() - started;

const screens = observations.flatMap((o) => [...o.animationFrames, o.screen]);
const rng = observations.flatMap((o) => o.rng);
const reference = example.reference;
const head = JSON.stringify(rng.slice(0, 40));
const firstDifference = (ours, theirs, start, equal) => {
    if (start < 0) return 0;
    let i = 0;
    while (i < ours.length && start + i < theirs.length && equal(ours[i], theirs[start + i])) i++;
    return i;
};
// Games of one seed (segments 1 and 3 of the kit) start with the same calls: of the places
// where the reference has our first 40, take the one that stays equal longest.
let rngStart = option('rng-from') === undefined ? -1 : Number(option('rng-from'));
if (rngStart < 0) {
    for (let i = 0; i + 40 <= reference.rng.length; i++) {
        if (JSON.stringify(reference.rng.slice(i, i + 40)) !== head) continue;
        if (rngStart < 0 || firstDifference(rng, reference.rng, i, (a, b) => a === b) > firstDifference(rng, reference.rng, rngStart, (a, b) => a === b)) rngStart = i;
    }
}
const screenStart = screens.length ? reference.screens.findIndex((s) => screensEqual(screens[0], s)) : -1;
const rngEqual = firstDifference(rng, reference.rng, rngStart, (a, b) => a === b);
const screensMatched = firstDifference(screens, reference.screens, screenStart, screensEqual);
const keysPlayed = observations.length - 1;
console.log(`segment ${segmentNumber}: ${keysPlayed}/${segment.keys.length} keys played in ${ms} ms${error ? `, then: ${error.stack.split('\n').slice(0, 4).map((line) => line.replace(/data:text\/javascript\S*?(:\d+:\d+\)?)$/, 'data:...$1')).join('\n    ')}` : ''}`);
// the observation (0: the launch's, k: after key k) whose RNG holds call i
const observationOf = (i) => { let n = 0; return observations.findIndex((o) => (n += o.rng.length) > i); };
console.log(`RNG: ${rng.length} calls, reference from call ${rngStart}; equal for ${rngEqual}${rngEqual === rng.length ? ' (all)' : `, then differs at observation ${observationOf(rngEqual)} (key ${JSON.stringify(segment.keys[observationOf(rngEqual) - 1])})`}`);
if (rngStart >= 0 && rngEqual < rng.length) {
    const from = Math.max(0, rngEqual - show);
    for (let i = from; i < rngEqual + show && i < rng.length; i++) {
        const theirs = reference.rng[rngStart + i];
        console.log(`  ${String(i).padStart(5)} ${i === rngEqual ? '>' : ' '} ours ${rng[i].padEnd(16)} reference ${theirs}`);
    }
}
console.log(`screens: ${screens.length}, reference from screen ${screenStart}; equal for ${screensMatched}${screensMatched === screens.length ? ' (all)' : ''}`);
if (screenStart >= 0 && screensMatched < screens.length) {
    const text = (s) => s.cells.map((row) => row.map((c) => c.ch).join('').trimEnd());
    const ours = text(screens[screensMatched]), theirs = reference.screens[screenStart + screensMatched] ? text(reference.screens[screenStart + screensMatched]) : [];
    for (let r = 0; r < 24; r++) if (ours[r] !== theirs[r]) console.log(`  row ${String(r).padStart(2)} ours      |${ours[r]}\n         reference |${theirs[r] ?? ''}`);
}
process.exitCode = error || rngEqual < rng.length || screensMatched < screens.length ? 1 : 0;
