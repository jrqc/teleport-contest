// Our own recorded sessions (CLAUDE.md 4.4): tests/sessions/*.session.json, recorded by
// the Phase 2 recorder from the .recipe.json next to each (node tools/p2/record.mjs
// tests/sessions tests/sessions/X.recipe.json). Each must pass completely under the
// Phase 2 scorer (tools/p2/score.mjs), which passes every segment's launch config. Most are regression cases found by
// tools/fuzz/run.mjs, reduced by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DIR = path.join(ROOT, 'tests/sessions');
for (const f of readdirSync(DIR).filter((f) => f.endsWith('.session.json')).sort()) {
    test(`own session ${f}`, () => {
        const c = spawnSync(process.execPath, [path.join(ROOT, 'tools/p2/score.mjs'), '--json', path.join(DIR, f)], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
        const line = c.stdout.trim().split('\n').pop();
        assert.ok(line && line.startsWith('{'), `scorer: ${c.stderr.slice(-400)}`);
        const m = JSON.parse(line);
        assert.equal(`${m.screens}/${m.screensTotal} screens, ${m.rng}/${m.rngTotal} rng`, `${m.screensTotal}/${m.screensTotal} screens, ${m.rngTotal}/${m.rngTotal} rng`);
    });
}
