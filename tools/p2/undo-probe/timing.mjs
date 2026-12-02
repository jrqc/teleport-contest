// tools/p2/undo-probe/timing.mjs: Stage 1.4 undo feasibility timing (experiment; engine from build.sh).
// Runs Phase 2 kit recordings on an engine transpiled with the probe patch
// (probe_capture / probe_free / probe_restore, probe.patch) and times, at every
// top-level command boundary (a key read with parse() under rhack() on the stack):
//   capture  = probe_capture: NetHack's checkpoint write, current level + game state, WRITING only
//   restore  = probe_free + probe_restore: free what the save code frees, read it back, docrt
// plus the engine's own time per key and per move, and a ^R workload at the end of each
// session (the judge's timed workload: forward ^R moves, then a counted undo).
// Usage: node tools/p2/undo-probe/timing.mjs ENGINE_JS MODE OUT.json SESSION.json...
//   MODE: none | capture | restore (capture + free + restore at every boundary)
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [engine, mode, outFile, ...files] = process.argv.slice(2);
const imp = (p) => import(pathToFileURL(path.join(path.resolve(engine), p)).href);
globalThis.__nhQuiet = true;
const { bootProcess, encodeScreen } = await imp('nhprocess.js');
const save = await imp('nh/save.js'), restore = await imp('nh/restore.js'), fs = await imp('crt/fs.js');
Error.stackTraceLimit = 60;

const atBoundary = () => { const s = new Error().stack; return / parse[ (]/.test(s) && / rhack[ (]/.test(s); };
const probeNode = () => { for (const [k, n] of fs.fsState.nodes) if (/\.127$/.test(k)) return n; return null; };
const memStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } }; };

const out = { mode, sessions: [] };
for (const f of files) {
    const s = JSON.parse(readFileSync(f, 'utf8'));
    const storage = memStorage();
    const rec = { name: path.basename(f, '.session.json'), keyMs: [], moveMs: [], captureMs: [], captureBytes: [], freeMs: [], restoreMs: [], ctrlRMs: [], screens: 0, screensOk: 0, error: null };
    for (let si = 0; si < s.segments.length; si++) {
        const seg = s.segments[si], last = si === s.segments.length - 1;
        const keys = Array.from(seg.moves.replace(/\r/g, '\n'), (c) => c.charCodeAt(0));
        const want = seg.steps.map((x) => x.screen);
        let ki = 0, ctrlR = 0, tGive = null, tMove = null, inCtrlR = false, starve, step = 0;
        const starved = new Promise((r) => { starve = r; });
        const readKey = async () => {
            const t = performance.now();
            if (tGive !== null) (inCtrlR ? rec.ctrlRMs : rec.keyMs).push(t - tGive);
            const boundary = atBoundary();
            if (boundary && !inCtrlR) { if (tMove !== null) rec.moveMs.push(t - tMove); tMove = t; }
            if (boundary && mode !== 'none' && ki > 0) {
                const a = performance.now();
                await save.probe_capture();
                const b = performance.now();
                const n = probeNode();
                if (n && n.persist) n.persist = false;   // keep the probe file out of storage (first sample excluded)
                else { rec.captureMs.push(b - a); rec.captureBytes.push(n ? n.size : 0); }
                if (mode === 'restore') {
                    const c = performance.now();
                    await save.probe_free();
                    const d = performance.now();
                    await restore.probe_restore();
                    const e = performance.now();
                    rec.freeMs.push(d - c); rec.restoreMs.push(e - d);
                }
            }
            if (ki < keys.length) { tGive = performance.now(); return keys[ki++]; }
            // the judge's workload: ^R moves at the end of the last segment
            if (last && boundary && ctrlR < 30) { ctrlR++; inCtrlR = true; tGive = performance.now(); return 0x12; }
            starve();
            return new Promise(() => {});
        };
        const p = bootProcess({ seed: seg.seed, datetime: seg.datetime, nethackrc: seg.nethackrc, storage,
            tzOffset: seg.tzOffset, configfile_path: seg.configfile_path, unix_username: seg.unix_username,
            keys: '', readKey,
            onMarker: (m) => {
                if (m.kind !== 'input' || inCtrlR) return;
                if (step < want.length && want[step]) {
                    rec.screens++;
                    const got = encodeScreen(m.payload);
                    if (got === want[step]) rec.screensOk++;
                    else if (!rec.firstBad) rec.firstBad = { segment: si, step, key: JSON.stringify(seg.moves.slice(Math.max(0, step - 3), step)), got, want: want[step] };
                }
                step++;
            } });
        const r = await Promise.race([p.done, starved]);
        if (r && r.error) { rec.error = String(r.error.stack || r.error).split('\n').slice(0, 4).join(' | '); break; }
    }
    out.sessions.push(rec);
    process.stderr.write(`${rec.name} moves ${rec.moveMs.length} captures ${rec.captureMs.length} screens ${rec.screensOk}/${rec.screens}${rec.error ? ' ERROR ' + rec.error.slice(0, 200) : ''}\n`);
}
writeFileSync(outFile, JSON.stringify(out));
