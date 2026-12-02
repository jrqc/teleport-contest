// tools/p2/lib.mjs: recording and scoring Phase 2 sessions, shared by tools/p2/record.mjs,
// tools/p2/score.mjs and the fuzzer (tools/fuzz/).
//
// Recording is the kit's: scripts/record-session.mjs, unmodified, driving the recorder that
// `bash nethack-c/build-recorder.sh` builds, each segment with its launch config (tzOffset,
// configfile_path, unix_username). On macOS the recorder needs a writable /home/<user> (the
// directory of configfile_path), which the automounter owns: /home is mapped to a scratch
// directory for the kit script (homemap-preload.mjs) and for NetHack
// (tools/recorder-env/homemap.c). On Linux the script runs as is.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, rmSync, readFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const NETHACKDIR = path.join(ROOT, 'nethack-c/recorder/install/games/lib/nethackdir');
const KIT = path.join(ROOT, 'scripts/record-session.mjs');

/**
 * What the kit script needs on this host, using workDir for its /home: { env, nodeArgs }.
 * One per concurrent recorder (each needs its own /home and install directory).
 */
export function hostSetup(workDir) {
    if (process.platform !== 'darwin') return { env: {}, nodeArgs: [] };
    mkdirSync(path.join(ROOT, '.cache/p2'), { recursive: true });
    const dylib = path.join(ROOT, '.cache/p2/homemap.dylib');
    if (!existsSync(dylib)) execFileSync('clang', ['-dynamiclib', '-O2', '-o', dylib, path.join(ROOT, 'tools/recorder-env/homemap.c')]);
    const real = path.join(workDir, 'home');
    rmSync(real, { recursive: true, force: true });
    mkdirSync(real, { recursive: true });
    const wrapper = path.join(workDir, 'nethack');
    writeFileSync(wrapper, `#!/bin/sh\nTELEPORT_HOMEMAP_FROM=/home TELEPORT_HOMEMAP_REAL='${real}' DYLD_INSERT_LIBRARIES='${dylib}' exec '${path.join(NETHACKDIR, 'nethack')}' "$@"\n`, { mode: 0o755 });
    return { env: { NETHACK_BINARY: wrapper, P2_HOME_REAL: real }, nodeArgs: ['--import', path.join(ROOT, 'tools/p2/homemap-preload.mjs')] };
}

function run(cmd, args, env, timeout) {
    return new Promise((resolve) => {
        const c = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env } });
        let err = '';
        const t = setTimeout(() => c.kill('SIGKILL'), timeout);
        c.stderr.on('data', (d) => { err += d; });
        c.stdout.on('data', () => {});
        c.on('close', (code) => { clearTimeout(t); resolve({ code, err }); });
    });
}

/** Input boundaries missing from a recording (segments with fewer than keys + 1 steps). */
const missing = (file) => JSON.parse(readFileSync(file, 'utf8')).segments
    .reduce((a, g) => a + Math.max(0, (g.moves || '').length + 1 - g.steps.length), 0);

/**
 * Record recipe into dest with the kit script: { ok, missing, error }. install is the game
 * directory to use (concurrent recorders need their own copies). The kit script now and then
 * misses a segment's last input boundary (Phase 1, and 1 of the 44 public recipes here), while
 * a game that ends early never reads its last keys: a recording with fewer than keys + 1
 * input boundaries is made again until two attempts agree (at most three), the longest kept;
 * missing is what is still missing then.
 */
export async function recordSession(recipe, dest, { install = NETHACKDIR, setup }) {
    const tmp = `${dest}.try`;
    let best = Infinity, prev = null, error = '';
    for (let attempt = 0; attempt < 3; attempt++) {
        const r = await run(process.execPath, [...setup.nodeArgs, KIT, recipe, tmp], { ...setup.env, NETHACK_INSTALL: install }, 600_000);
        if (r.code !== 0 || !existsSync(tmp)) { error = r.err.trim().split('\n').slice(-3).join(' | '); continue; }
        const m = missing(tmp);
        if (m < best) { best = m; renameSync(tmp, dest); }
        if (m === 0 || m === prev) break;
        prev = m;
    }
    rmSync(tmp, { force: true });
    return best === Infinity ? { ok: false, error } : { ok: true, missing: best };
}

/** A session's storage: localStorage-shaped, shared by its segments. */
export function memoryStorage() {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); },
        removeItem: (k) => { m.delete(k); }, clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null,
        get length() { return m.size; } };
}

/** runSegment's input for a recorded segment: its launch config and keys. */
export function segmentInput(seg, storage) {
    const input = { seed: seg.seed, datetime: seg.datetime, nethackrc: seg.nethackrc, moves: seg.moves, storage };
    for (const k of ['tzOffset', 'configfile_path', 'unix_username']) if (seg[k] !== undefined) input[k] = seg[k];
    return input;
}

/**
 * Score js/jsmain.js runSegment on one recording. Segments run in order with one shared
 * storage. Screens compare positionally per input boundary: a match is the same encoded
 * screen (both sides encode the C payload as record-session.mjs does) and the same cursor;
 * a blank recorded screen is not compared (the Phase 1 runner's rule). RNG compares
 * positionally, without the recording's "@ caller" tags.
 */
export async function scoreSession(file, runSegment) {
    const s = JSON.parse(readFileSync(file, 'utf8'));
    const storage = memoryStorage();
    const r = { screens: 0, screensTotal: 0, rng: 0, rngTotal: 0, firstScreen: null, firstRng: null, error: null, ms: 0 };
    const t0 = performance.now();
    let step0 = 0, rng0 = 0;
    for (const seg of s.segments) {
        const g = await runSegment(segmentInput(seg, storage));
        if (g.error && !r.error) r.error = String(g.error.message || g.error).slice(0, 200);
        const screens = g.getStepScreens(), cursors = g.getStepCursors();
        seg.steps.forEach((st, i) => {
            if (!st.screen) return;
            r.screensTotal++;
            const c = st.cursor, j = cursors[i];
            if (screens[i] === st.screen && (!c || (j && c[0] === j[0] && c[1] === j[1]))) r.screens++;
            else if (r.firstScreen === null) r.firstScreen = step0 + i;
        });
        const want = seg.steps.flatMap((st) => st.rng || []), got = g.getRngLog();
        want.forEach((w, i) => {
            r.rngTotal++;
            if (got[i] === w.replace(/ @ .*$/, '')) r.rng++;
            else if (r.firstRng === null) r.firstRng = { index: rng0 + i, js: got[i] ?? '(end)', c: w };
        });
        if (got.length > want.length && r.firstRng === null) r.firstRng = { index: rng0 + want.length, js: got[want.length], c: '(end)' };
        step0 += seg.steps.length; rng0 += want.length;
    }
    r.ms = Math.round(performance.now() - t0);
    r.passed = r.screens === r.screensTotal && r.rng === r.rngTotal && r.firstRng === null && !r.error;
    return r;
}
