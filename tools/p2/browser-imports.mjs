#!/usr/bin/env node
// tools/p2/browser-imports.mjs: the judged sources import nothing a browser lacks.
//
//   node tools/p2/browser-imports.mjs
//
// Reads every .js and .mjs file under package.json's phase2.sources and phase2-adapter.mjs, and
// fails (exit 1) on an import a browser cannot load: a Node module (node:util, fs, path, ...), any
// bare name (a browser resolves only URLs), or a require() call. Allowed: relative paths
// ('./x.js', '../x.js') and data: URLs. A dynamic import() of a computed URL (the extension host's
// data: URLs) cannot be read statically; tools/p2/browser-check.mjs runs the code in a browser.
// The hosted Play page (mazesofmenace.ai/play/<owner>/) loads phase2-adapter.mjs in a browser, and
// one `import ... from 'node:util'` there failed the whole page (2026-12-10).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sources = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).phase2.sources;

function filesUnder(rel) {
    const full = path.join(ROOT, rel);
    if (!statSync(full).isDirectory()) return [rel];
    return readdirSync(full).sort().flatMap((name) => filesUnder(path.join(rel, name)));
}
const files = [...sources.flatMap(filesUnder), 'phase2-adapter.mjs'].filter((file) => /\.m?js$/.test(file));

const { specifiers } = await import(path.join(ROOT, 'js/crt/loader.js'));
// require() at the start of a statement, outside comments (the tokenizer skips those for imports)
const REQUIRE = /^[^/*\n]*?(?<![.\w])require\s*\(/gm;
const browserLoadable = (specifier) => /^\.{1,2}\//.test(specifier) || specifier.startsWith('data:');

// Each file's import specifiers, found by the extension host's own tokenizer (js/crt/loader.js:
// comments, strings, template literals and regular expressions are skipped).
const problems = [];
let imports = 0;
for (const file of files) {
    const text = readFileSync(path.join(ROOT, file), 'utf8');
    const lineOf = (index) => text.slice(0, index).split('\n').length;
    for (const { start, value } of specifiers(text)) {
        imports++;
        if (!browserLoadable(value)) problems.push(`${file}:${lineOf(start)}: imports '${value}', which a browser cannot load`);
    }
    for (const match of text.matchAll(REQUIRE)) problems.push(`${file}:${lineOf(match.index)}: calls require(), which a browser has not`);
}
for (const problem of problems) console.log(`BAD  ${problem}`);
console.log(`${files.length} files, ${imports} import specifiers: ${problems.length ? `${problems.length} not loadable in a browser` : 'all loadable in a browser'}`);
process.exit(problems.length ? 1 : 0);
