#!/usr/bin/env node
// tools/readability/mkdiff.mjs: the diff the readability judge's reader sees, as we understand it
// (phase2/README.md "Diff Readability"): 8e69e35..REV over package.json's phase2.sources and
// phase2-adapter.mjs, files in bytewise path order, each file's comments blanked by the kit's own
// JavaScript scanner (phase2/diff/code-delta.mjs scanJsLike, which the kit does not export: it is
// loaded here from the kit file's text with one export line added), trailing blanks and runs of
// blank lines dropped. The probe (tools/readability/README.md) gives a reader this file.
//
// Usage: node tools/readability/mkdiff.mjs [REV] > OUT.diff
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BASE = '8e69e35b2b9c4d262c62e4c7070f360c8aeefddc';
const rev = process.argv[2] ?? 'HEAD';
const kit = readFileSync(path.join(ROOT, 'phase2/diff/code-delta.mjs'), 'utf8') + '\nexport { scanJsLike };\n';
const { scanJsLike } = await import(`data:text/javascript;base64,${Buffer.from(kit).toString('base64')}`);

const git = (...args) => execFileSync('git', args, { cwd: ROOT, maxBuffer: 1 << 30, encoding: 'utf8' });
const show = (at, file) => { try { return git('show', `${at}:${file}`); } catch { return ''; } };   // '' for a file new or gone
const strip = (file, text) => {
    if (!/\.m?js$/.test(file)) return text;
    const code = scanJsLike(text).map((span) => span.text).join('');
    return code.split('\n').map((line) => line.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n');
};
const sources = JSON.parse(show(rev, 'package.json')).phase2.sources;
const files = git('diff', '--name-only', BASE, rev, '--', ...sources, 'phase2-adapter.mjs').split('\n').filter(Boolean)
    .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
const scratch = mkdtempSync(path.join(tmpdir(), 'mkdiff-'));
const before = path.join(scratch, 'a'), after = path.join(scratch, 'b');
let out = '';
for (const file of files) {
    writeFileSync(before, strip(file, show(BASE, file)));
    writeFileSync(after, strip(file, show(rev, file)));
    let diff = '';
    try { execFileSync('git', ['diff', '--no-index', '-U3', before, after], { encoding: 'utf8', maxBuffer: 1 << 30 }); } catch (error) { diff = error.stdout; }
    if (diff) out += `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n${diff.split('\n').slice(4).join('\n')}`;
}
rmSync(scratch, { recursive: true });
process.stdout.write(out);
