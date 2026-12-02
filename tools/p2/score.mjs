#!/usr/bin/env node
// tools/p2/score.mjs: score the engine (js/jsmain.js runSegment) against Phase 2 recordings
// (tools/p2/record.mjs). Unlike frozen/ps_test_runner.mjs, which passes only seed, datetime,
// nethackrc and moves, every segment's launch config is passed (tzOffset, configfile_path,
// unix_username), as the Phase 2 adapter will receive it.
//
// Per session, segments run in order with one shared storage (save, bones, record).
// Screens compare positionally per input boundary: a match is the same encoded screen
// (both sides encode the C payload the way record-session.mjs does) and the same cursor;
// a blank recorded screen is not compared (the Phase 1 runner's rule). RNG compares
// positionally, without the recording's "@ caller" tags.
//
// What a match is: tools/p2/lib.mjs scoreSession.
//
// Usage: node tools/p2/score.mjs [--out DIR | --json] SESSION.json|DIR...
// Writes DIR (default results/p2/<timestamp>/) score.json + summary.md, compares with the
// previous run there and flags every session that went down. Exit 1 on any regression.
// --json: one JSON line per session on stdout, nothing written (the fuzzer's worker).
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT, scoreSession } from './lib.mjs';

const RES = path.join(ROOT, 'results/p2');
globalThis.__nhQuiet = true;
const { runSegment } = await import(path.join(ROOT, 'js/jsmain.js'));

const args = process.argv.slice(2);
let out = null, json = false;
if (args[0] === '--out') { out = args[1]; args.splice(0, 2); }
if (args[0] === '--json') { json = true; args.shift(); }
const files = args.flatMap((a) => (statSync(a).isDirectory()
    ? readdirSync(a).filter((f) => f.endsWith('.session.json')).sort().map((f) => path.join(a, f)) : [a]));
if (!files.length) { console.error('usage: node tools/p2/score.mjs [--out DIR] SESSION.json|DIR...'); process.exit(2); }

const per = {};
for (const f of files) {
    const name = path.basename(f).replace(/\.session\.json$/, '');
    per[name] = await scoreSession(f, runSegment);
    const x = per[name];
    if (json) { console.log(JSON.stringify({ name, ...x })); continue; }
    console.log(`${x.passed ? 'PASS' : 'FAIL'} ${name}  screens ${x.screens}/${x.screensTotal}  rng ${x.rng}/${x.rngTotal}  ${x.ms} ms`
        + (x.passed ? '' : `  first screen ${x.firstScreen ?? '-'}${x.firstRng ? `, first rng ${x.firstRng.index}: js ${x.firstRng.js} | c ${x.firstRng.c}` : ''}${x.error ? `  ERROR ${x.error}` : ''}`));
}
if (json) process.exit(0);
const sum = (k) => Object.values(per).reduce((a, x) => a + x[k], 0);
const totals = { sessions: files.length, passed: Object.values(per).filter((x) => x.passed).length,
    screens: sum('screens'), screensTotal: sum('screensTotal'), rng: sum('rng'), rngTotal: sum('rngTotal'),
    maxMs: Math.max(...Object.values(per).map((x) => x.ms)) };

mkdirSync(RES, { recursive: true });
const prevDirs = readdirSync(RES).filter((d) => existsSync(path.join(RES, d, 'score.json'))).sort();
const prev = prevDirs.length ? JSON.parse(readFileSync(path.join(RES, prevDirs.at(-1), 'score.json'), 'utf8')) : null;
const regressions = [];
if (prev) for (const [n, x] of Object.entries(per)) {
    const p = prev.per[n];
    if (p && (x.screens < p.screens || x.rng < p.rng || (p.passed && !x.passed))) regressions.push(`${n}: screens ${p.screens}->${x.screens}, rng ${p.rng}->${x.rng}`);
}
const dir = out || path.join(RES, new Date().toISOString().replace(/[-:]/g, '').slice(0, 15));
mkdirSync(dir, { recursive: true });
writeFileSync(path.join(dir, 'score.json'), JSON.stringify({ totals, per }, null, 1) + '\n');
const line = `${totals.passed}/${totals.sessions} sessions, screens ${totals.screens}/${totals.screensTotal}, rng ${totals.rng}/${totals.rngTotal}, slowest ${totals.maxMs} ms`;
writeFileSync(path.join(dir, 'summary.md'), `# Phase 2 score\n\n${line}\n\n${regressions.length ? `## Regressions\n\n${regressions.map((r) => `- ${r}`).join('\n')}\n` : 'No regressions against the previous run.\n'}`);
console.log(line);
if (regressions.length) { console.log(`REGRESSIONS (${regressions.length}):\n  ${regressions.join('\n  ')}`); process.exit(1); }
