// transpiler/c-patches through frontend/overlay.mjs: the Phase 2 patch series.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { applySeries, series, touched } from '../../transpiler/frontend/overlay.mjs';
import { TREE } from '../../transpiler/tree.mjs';

test('every patch applies, twice to the same bytes, and leaves the recorder tree alone', () => {
    const before = new Map(series().flatMap(touched).filter((f) => existsSync(path.join(TREE, f)))
        .map((f) => [f, readFileSync(path.join(TREE, f))]));
    const a = mkdtempSync(path.join(tmpdir(), 'cp-a-')), b = mkdtempSync(path.join(tmpdir(), 'cp-b-'));
    try {
        const ra = applySeries(series(), a), rb = applySeries(series(), b);
        assert.deepEqual(ra.files, rb.files);
        for (const f of ra.files) assert.ok(readFileSync(path.join(a, f)).equals(readFileSync(path.join(b, f))), f);
        for (const [f, bytes] of before) assert.ok(readFileSync(path.join(TREE, f)).equals(bytes), `recorder tree changed: ${f}`);
        // the overlay names each patched file at its tree path
        const o = JSON.parse(readFileSync(ra.overlay, 'utf8'));
        assert.deepEqual(o.roots.map((r) => path.relative(TREE, r.name)), ra.files);
    } finally { rmSync(a, { recursive: true, force: true }); rmSync(b, { recursive: true, force: true }); }
});

test('each patch says why before its first diff', () => {
    for (const p of series()) {
        const head = readFileSync(p, 'latin1').split(/^--- /m)[0].trim();
        assert.ok(head.length >= 40 && /^Phase 2: /.test(head), `${path.basename(p)}: starts with "Phase 2: <why>"`);
    }
});

test('no patch moves a line above an anonymous struct (its generated name carries the line)', () => {
    for (const p of series()) {
        // walk each file's hunks keeping the shift (lines added less lines removed so far):
        // an anonymous struct (struct/union/enum with no tag, or a typedef of one) must stay
        // on its line, so the shift must be 0 wherever one stands, and none may be removed.
        // A line-neutral edit above one (as many lines in as out) moves nothing.
        for (const part of readFileSync(p, 'latin1').split(/^--- /m).slice(1)) {
            const file = (part.match(/^\+\+\+ b\/(\S+)/m) || [])[1];
            if (!file || !existsSync(path.join(TREE, file))) continue;
            const src = readFileSync(path.join(TREE, file), 'latin1').split('\n');
            const anon = [];
            src.forEach((l, i) => { if (/\b(struct|union|enum)\s*\{/.test(l)) anon.push(i + 1); });
            const where = `${path.basename(p)} ${file}`;
            let shift = 0, next = 1;   // next: the first original line not yet passed
            const between = (from, to) => {   // original lines [from, to) outside the hunks
                for (const a of anon) assert.ok(a < from || a >= to || shift === 0, `${where}: the anonymous struct at line ${a} moves by ${shift}`);
            };
            for (const h of part.matchAll(/^@@ -(\d+)(?:,\d+)? \+\d+(?:,\d+)? @@[^\n]*\n((?:[ +\-\\][^\n]*\n?)*)/gm)) {
                let line = Number(h[1]);
                between(next, line);
                for (const l of h[2].split('\n')) {
                    if (l.startsWith('+')) { shift++; continue; }
                    if (l.startsWith('-')) {
                        assert.ok(!anon.includes(line), `${where}: removes the anonymous struct at line ${line}`);
                        shift--; line++; continue;
                    }
                    if (l.startsWith(' ')) {
                        assert.ok(!anon.includes(line) || shift === 0, `${where}: the anonymous struct at line ${line} moves by ${shift}`);
                        line++;
                    }
                }
                next = line;
            }
            between(next, Infinity);
        }
    }
});
