#!/usr/bin/env node
// tools/undo/fuzz.mjs: the differential undo fuzzer, the gate for every undo/redo change
// (owner, 2026-12-02/03; phase2/UNDO.md).
//
// No C recording is needed: the port is compared with itself. For a random game (a recipe of
// tools/fuzz/gen.mjs) and random command boundaries b1 < b2:
//   F  forward: every key once; its observations give the boundaries and their screens.
//   R  reference: the keys up to b1, then the undo conduct +1 (u.uconduct.reserved1, as
//      UNDO.md has the first key of a move after undos do), then a continuation C.
//   U  undo: the keys up to b2, then an undo of N moves (#undo N, N^Z, n N^Z, or ^Z N times),
//      which must return the observation F had at the target boundary (rng [], frames []),
//      then C, whose observations must equal R's: phase, turn, screen, rng, frames.
//   D  redo: the keys up to b2, the same undo, then #redo N, which must return F's
//      observation at b2; then F's own keys after b2 must give F's observations (redo keeps
//      the conduct as it was).
// The target is N moves back, or as far as history goes: historyLimit moves (sometimes set
// small here), and never before the game's first command boundary.
//
// The game is the recipe's first segment, or for the kinds that save and restore (saves,
// special) or leave bones (bones), any segment: a later one is a game restored from a save
// (or a new game that may load bones). The segments before it are played once, and each of
// F, R, U and D starts from a copy of the storage they left.
//
// The kind 'quendor' plays the kit's extension game (phase2/example/session.json segment 3:
// debug mode, mods:quendor, the module's files from phase2/extensions/quendor/) to its arrival
// in the module's branch, then random play of tools/fuzz/gen.mjs's grammar: undo and redo must
// roll the module's api.state back and forth with the rest of the game (extensions/API.md
// "Persistence"). Not in the default kinds (added 2026-12-10); --kinds ...,quendor.
//
// Usage: node tools/undo/fuzz.mjs [--n 20] [--seed 1] [--kinds play,deep,meta,opts,saves,special,bones]
//                                 [--jobs 4] [--out DIR] [--case kind:seed]
// Output: DIR (default results/undo-fuzz/<timestamp>/): summary.md, summary.json.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { gen, play, rng } from '../fuzz/gen.mjs';
import { InMemoryStorage } from '../../js/storage.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const opt = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i >= 0 ? process.argv[i + 1] : d; };

// ---------- one case ----------

/**
 * The options that decide how an undo is typed, as the game has them (an rc value can be
 * rejected, and the opts recipes change options during play): the number pad (counts after
 * 'n'), number_pad:-1 (^Y undoes), the undo option, extmenu (no #undo in the # menu).
 */
function liveFacts(iflags) {
    return {
        numpad: !!iflags.num_pad, undoKey: !iflags.num_pad && iflags.num_pad_mode === 1 ? '\x19' : '\x1a',
        undoOff: !iflags.undo, extmenu: !!iflags.extmenu,
    };
}

/** The observations of `keys`, from storage `saved` (a Map); with facts, also liveFacts() after each (index as obs). */
async function playKeys(createSession, config, saved, keys, between, facts) {
    const { iflags } = await import('../../js/nh/decl.js');
    const storage = new InMemoryStorage();
    for (const [k, v] of saved) storage.setItem(k, v);
    const { session, observation } = await createSession(config, { storage });
    const obs = [observation];
    if (facts) facts.push(liveFacts(iflags));
    for (let i = 0; i < keys.length; i++) {
        if (between) between(i);
        obs.push(await session.step(keys[i]));
        if (facts) facts.push(liveFacts(iflags));
        if (obs[obs.length - 1].phase === 'terminal') break;
    }
    return { session, obs };
}

const short = (o) => o && { phase: o.phase, turn: o.turn, rng: o.rng.length, frames: o.animationFrames.length };
function firstDiff(a, b) {
    for (const k of ['phase', 'turn', 'rng', 'animationFrames', 'screen']) {
        if (!isDeepStrictEqual(a?.[k], b?.[k])) {
            if (k === 'screen' && a && b) {
                const rows = a.screen.cells.map((r, i) => (isDeepStrictEqual(r, b.screen.cells[i]) && i >= 0 ? null : i)).filter((x) => x !== null);
                const txt = (s, i) => s.cells[i].map((c) => c.ch).join('').trimEnd();
                return { field: 'screen', cursor: [a.screen.cursor, b.screen.cursor], rows: rows.slice(0, 3).map((i) => ({ row: i, got: txt(a.screen, i), want: txt(b.screen, i) })) };
            }
            if (k === 'rng' && a && b) { const i = a.rng.findIndex((c, j) => c !== b.rng[j]); return { field: 'rng', at: i, got: a.rng.slice(i, i + 3), want: b.rng.slice(i, i + 3), lengths: [a.rng.length, b.rng.length] }; }
            return { field: k, got: JSON.stringify(a?.[k]).slice(0, 80), want: JSON.stringify(b?.[k]).slice(0, 80) };
        }
    }
    return null;
}

// ---- the 'quendor' kind: the kit's extension game, then random play ----
const KIT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../phase2');
/** A module named by its kit directory ({ id, entry, source }) with its files: module.json and its .mjs files. */
function moduleFiles({ id, entry, source }) {
    const files = {};
    const walk = (dir, prefix) => {
        for (const name of readdirSync(dir).sort()) {
            const rel = `${prefix}${name}`;
            if (statSync(path.join(dir, name)).isDirectory()) walk(path.join(dir, name), `${rel}/`);
            else if (name.endsWith('.mjs') || rel === 'module.json') files[rel] = readFileSync(path.join(dir, name), 'utf8');
        }
    };
    walk(path.join(KIT, source), '');
    return { id, entry, files };
}
/** The recipe of a 'quendor' case: the kit game's keys up to its arrival in the branch (after its ^T), then gen's play. */
function quendorRecipe(seed) {
    const kit = JSON.parse(readFileSync(path.join(KIT, 'example/session.json'), 'utf8')).segments[2];
    const keys = kit.keys.join('');
    const arrived = keys.indexOf('\x14') + 1;
    const r = rng(seed * 104729 + 3);
    return { segments: [{ ...kit.config, jsModules: kit.config.jsModules.map(moduleFiles), moves: keys.slice(0, arrived) + play(r, 100 + r.int(300), { meta: 2 }) }] };
}

/** A segment's launch config; $undoCheck verifies the tables the history takes as fixed (js/adapter/undo/state.js). */
function launchConfig(seg) {
    const config = { seed: seg.seed, datetime: seg.datetime, nethackrc: seg.nethackrc, tzOffset: seg.tzOffset ?? 0, $undoCheck: true };
    if (seg.configfile_path) config.configfile_path = seg.configfile_path;
    if (seg.jsModules) config.jsModules = seg.jsModules;
    return config;
}

export async function runCase(kind, seed) {
    const { createSession } = await import('../../phase2-adapter.mjs');
    const { u } = await import('../../js/nh/decl.js');
    const r = rng(seed * 7919 + 17);
    const segments = (kind === 'quendor' ? quendorRecipe(seed) : gen(kind, seed)).segments;
    const res = { kind, seed };
    // a later segment (a restored game, or a new game after bones) for the kinds with more
    // than one; the first segment otherwise
    const si = segments.length > 1 ? 1 + r.int(segments.length - 1) : 0;
    const saved = new Map();
    if (si > 0) {
        const storage = new InMemoryStorage();
        for (const seg of segments.slice(0, si)) {
            const { session } = await createSession(launchConfig(seg), { storage });
            for (const k of seg.moves.replace(/\r/g, '\n')) if ((await session.step(k)).phase === 'terminal') break;
            await session.close();
        }
        for (let i = 0; i < storage.length; i++) saved.set(storage.key(i), storage.getItem(storage.key(i)));
        // what the game starts from: a save file, bones, or neither (the segment before
        // ended the game another way, and this one is a new game)
        const files = [...saved.keys()];
        res.segment = si;
        res.from = files.some((k) => /\/save\//.test(k)) ? 'save' : files.some((k) => /\/bon[^/]*$/.test(k)) ? 'bones' : 'new game';
    }
    const seg = segments[si];
    const config = launchConfig(seg);
    const limit = r.chance(0.2) ? 1 + r.int(8) : 100;
    if (limit !== 100) config.historyLimit = limit;
    const keys = [...seg.moves.replace(/\r/g, '\n')];

    // F
    const Ffacts = [];
    const F = await playKeys(createSession, config, saved, keys, null, Ffacts);
    await F.session.close();
    const B = F.obs.map((o, i) => (o.phase === 'command' ? i : -1)).filter((i) => i >= 0);
    // a move that is a cancelled # prompt is no move (UNDO.md "Cancelling"): leave such games out
    for (let j = 0; j + 1 < B.length; j++) if (keys[B[j]] === '#' && '\x1b\n'.includes(keys[B[j] + 1])) return { ...res, skipped: 'cancelled # prompt' };
    if (B.length < 3) return { ...res, skipped: `${B.length} command boundaries` };
    const p2 = 1 + r.int(B.length - 1), b2 = B[p2];
    const N = 1 + r.int(Math.min(p2 + 2, 12));
    const t = B[p2 - Math.min(N, p2, limit)];
    const facts = Ffacts[b2];
    if (facts.undoOff) return { ...res, skipped: 'the undo option is off at b2' };
    // with extmenu the # menu leaves out undo and redo: only the key forms, and no redo check
    const form = N <= 4 && r.chance(0.25) ? 'repeat' : facts.extmenu ? 'count' : r.pick(['ext', 'count']);
    const undoKeys = form === 'ext' ? `#undo${N > 1 ? ' ' + N : ''}\n`
        : form === 'count' ? (N > 1 ? (facts.numpad ? 'n' : '') + N : '') + facts.undoKey
            : facts.undoKey.repeat(N);
    const C = [...(r.chance(0.5) ? play(rng(seed * 31 + 5), 20 + r.int(120), { meta: 1 }) : keys.slice(b2).join('')).replace(/\r/g, '\n')];
    Object.assign(res, { limit, b2, N, target: t, form, undo: JSON.stringify(undoKeys), cLength: C.length });

    // R: keys to the target, conduct +1, then C
    const R = await playKeys(createSession, config, saved, [...keys.slice(0, t), ...C], (i) => { if (i === t) u.uconduct.reserved1 += 1; });
    await R.session.close();
    if (!isDeepStrictEqual(R.obs[t], F.obs[t])) return { ...res, fail: 'R differs from F before the continuation (nondeterminism)', diff: firstDiff(R.obs[t], F.obs[t]) };

    // U: keys to b2, the undo, then C
    const U = await playKeys(createSession, config, saved, [...keys.slice(0, b2), ...undoKeys, ...C]);
    await U.session.close();
    const want = { ...F.obs[t], rng: [], animationFrames: [] };
    const afterUndo = U.obs[b2 + undoKeys.length];
    let d = firstDiff(afterUndo, want);
    if (d) return { ...res, fail: 'the undo did not return the target boundary', got: short(afterUndo), diff: d };
    if (form === 'repeat') {
        for (let k = 1; k < N; k++) {
            const tk = B[p2 - Math.min(k, p2, limit)];
            d = firstDiff(U.obs[b2 + k], { ...F.obs[tk], rng: [], animationFrames: [] });
            if (d) return { ...res, fail: `undo ${k} of ${N} did not return its boundary`, diff: d };
        }
    }
    for (let i = 0; i < C.length; i++) {
        const a = U.obs[b2 + undoKeys.length + 1 + i], b = R.obs[t + 1 + i];
        if (!a && !b) break;
        d = firstDiff(a, b);
        if (d) return { ...res, fail: `continuation key ${i} (${JSON.stringify(C[i])}) differs from playing it directly`, got: short(a), want: short(b), diff: d };
    }

    // D: keys to b2, the undo, #redo N, then F's keys after b2
    if (t < b2 && !facts.extmenu) {
        const M = B.filter((b) => b > t && b <= b2).length;
        const redoKeys = `#redo${M > 1 ? ' ' + M : ''}\n`;
        const D = await playKeys(createSession, config, saved, [...keys.slice(0, b2), ...undoKeys, ...redoKeys, ...keys.slice(b2)]);
        await D.session.close();
        const base = b2 + undoKeys.length + redoKeys.length;
        d = firstDiff(D.obs[base], { ...F.obs[b2], rng: [], animationFrames: [] });
        if (d) return { ...res, fail: `#redo ${M} did not return to b2`, diff: d };
        for (let i = b2 + 1; i < F.obs.length; i++) {
            d = firstDiff(D.obs[base + i - b2], F.obs[i]);
            if (d) return { ...res, fail: `after redo, key ${i} differs from the forward game`, diff: d };
        }
    }
    return { ...res, pass: true };
}

// ---------- driver ----------

if (process.argv.includes('--worker')) {
    // one shard: cases on stdin as JSON lines out
    const cases = JSON.parse(opt('worker', '[]'));
    for (const [kind, seed] of cases) {
        let r;
        try { r = await runCase(kind, seed); } catch (e) { r = { kind, seed, fail: 'exception', error: String(e.stack || e).split('\n').slice(0, 4).join(' | ') }; }
        process.stdout.write(JSON.stringify(r) + '\n');
    }
    process.exit(0);
}

const one = opt('case', null);
const kinds = opt('kinds', 'play,deep,meta,opts,saves,special,bones').split(',');
const n = Number(opt('n', 20)), seed0 = Number(opt('seed', 1)), jobs = Number(opt('jobs', Math.max(2, Math.floor(os.cpus().length / 2))));
const cases = one ? [[one.split(':')[0], Number(one.split(':')[1])]] : [];
if (!one) for (let i = 0; i < n; i++) for (const k of kinds) cases.push([k, seed0 + i]);
const ts = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '');
const OUT = opt('out', path.join(ROOT, 'results', 'undo-fuzz', ts));
mkdirSync(OUT, { recursive: true });

const shards = Array.from({ length: Math.min(jobs, cases.length) }, (_, j) => cases.filter((_, i) => i % jobs === j));
const results = [];
await Promise.all(shards.map((sh) => new Promise((resolve) => {
    const c = spawn(process.execPath, ['--no-warnings', fileURLToPath(import.meta.url), '--worker', JSON.stringify(sh)], { cwd: ROOT });
    let buf = '';
    c.stdout.on('data', (d) => {
        buf += d;
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
            const r = JSON.parse(buf.slice(0, nl)); buf = buf.slice(nl + 1);
            results.push(r);
            process.stderr.write(`${`${r.kind}-${r.seed}${r.segment ? '/' + r.segment : ''}`.padEnd(14)} ${r.from ? `(${r.from}) ` : ''}${r.pass ? 'ok' : r.skipped ? `skip (${r.skipped})` : `FAIL ${r.fail}`}\n`);
        }
    });
    let err = '';
    c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => {
        // a worker that died: its cases that did not report are failures, with its error
        for (const [kind, seed] of sh) {
            if (results.some((r) => r.kind === kind && r.seed === seed)) continue;
            const r = { kind, seed, fail: `worker exited (${code})`, error: err.trim().split('\n').slice(-4).join(' | ') };
            results.push(r);
            process.stderr.write(`${`${kind}-${seed}`.padEnd(12)} FAIL ${r.fail}\n`);
        }
        resolve();
    });
})));
results.sort((a, b) => a.kind.localeCompare(b.kind) || a.seed - b.seed);
const pass = results.filter((r) => r.pass), fail = results.filter((r) => r.fail), skip = results.filter((r) => r.skipped);
const groups = new Map();
for (const r of fail) { const k = r.fail.replace(/\d+/g, 'N'); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
const from = (f) => results.filter((r) => (r.from ?? 'first segment') === f);
const origins = ['first segment', 'save', 'bones', 'new game'].map((f) => [f, from(f)]).filter(([, rs]) => rs.length)
    .map(([f, rs]) => `${f} ${rs.length} (${rs.filter((r) => r.pass).length} pass, ${rs.filter((r) => r.fail).length} fail)`).join('; ');
const md = [`# Undo fuzz ${ts}`, '', `${results.length} cases: ${pass.length} pass, ${fail.length} fail, ${skip.length} skipped`, '', `Games: ${origins}.`, '',
    ...(fail.length ? ['| Cases | Failure | Examples |', '|---|---|---|', ...[...groups].map(([k, rs]) => `| ${rs.length} | ${k} | ${rs.slice(0, 4).map((x) => `${x.kind}:${x.seed}${x.segment ? '/' + x.segment : ''}`).join(', ')} |`)] : [])];
writeFileSync(path.join(OUT, 'summary.md'), md.join('\n') + '\n');
writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify({ ts, cases: results.length, pass: pass.length, fail: fail.length, skipped: skip.length, results }, null, 1) + '\n');
console.log(md.slice(0, 5).join('\n') + `\n${OUT}`);
process.exitCode = fail.length ? 1 : 0;
