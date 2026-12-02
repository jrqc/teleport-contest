// tools/p2/undo-probe/stats.mjs: summarize timing.mjs outputs (DIR/ut-<mode>.json): median / p95 / max, pooled.
import { readFileSync, existsSync } from 'node:fs';
const S = process.argv[2];
const q = (a, p) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const f = (x) => (Number.isNaN(x) ? '-' : x >= 100 ? x.toFixed(0) : x.toFixed(2));
const row = (name, a, unit = 'ms') => `| ${name} | ${a.length} | ${f(q(a, 0.5))} | ${f(q(a, 0.95))} | ${f(Math.max(...a))} | ${unit} |`;
for (const mode of ['none', 'capture', 'restore']) {
    const file = `${S}/ut-${mode}.json`;
    if (!existsSync(file)) continue;
    const d = JSON.parse(readFileSync(file, 'utf8'));
    const all = (k) => d.sessions.flatMap((s) => s[k]);
    const ok = d.sessions.filter((s) => s.screensOk === s.screens && !s.error).length;
    console.log(`\n## ${mode}: ${d.sessions.length} sessions, ${ok} keep every screen; screens ${d.sessions.reduce((a, s) => a + s.screensOk, 0)}/${d.sessions.reduce((a, s) => a + s.screens, 0)}; errors ${d.sessions.filter((s) => s.error).length}\n`);
    console.log('| Measure | n | median | p95 | max | unit |\n|---|---|---|---|---|---|');
    console.log(row('engine time per key', all('keyMs')));
    console.log(row('engine time per move (boundary to boundary, incl. probes)', all('moveMs')));
    console.log(row('^R move (end-of-session workload)', all('ctrlRMs')));
    if (mode !== 'none') {
        console.log(row('capture (level + game state, write-only)', all('captureMs')));
        console.log(row('capture size', all('captureBytes').map((b) => b / 1024), 'KiB'));
    }
    if (mode === 'restore') {
        console.log(row('free (save code, FREEING only)', all('freeMs')));
        console.log(row('restore (game state + level + display)', all('restoreMs')));
        const fr = d.sessions.flatMap((s) => s.freeMs.map((x, i) => x + s.restoreMs[i]));
        console.log(row('free + restore', fr));
    }
}
