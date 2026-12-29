#!/usr/bin/env node
// tools/p2/browser-check.mjs: the adapter works in a browser as it does in Node.
//
//   node tools/p2/browser-check.mjs [--chrome PATH] [--timeout SECONDS]
//
// The hosted Play page (mazesofmenace.ai/play/<owner>/) runs phase2-adapter.mjs in a browser, where
// a Node-only import or global stops the whole page. This check plays the kit's worked example
// (phase2/example/session.json: a new game, an import, a Quendor game with its module loaded from
// data: URLs, an import of a Quendor record) twice, with the same script (tools/p2/browser-play.mjs):
// here in Node, then in headless Chrome on a page this tool serves from the repository
// (tools/p2/browser-check.html). It fails unless
//   - Node's play matches the example's reference (screens as the judge compares them, RNG calls);
//   - the browser's play loads and finishes, and every observation and every checkpoint export
//     equals Node's.
// Chrome: --chrome PATH, else $CHROME, else the macOS application, else chromium or google-chrome
// on the PATH. It runs with a fresh profile in a temporary directory, removed afterwards. On an
// Apple-silicon Mac whose Node runs as x86-64 under Rosetta, a universal Chrome started from it
// runs as x86-64 too, and Rosetta makes its JavaScript about 70 times slower (the example took
// 140 s against 5 s natively): there Chrome is started as arm64 (/usr/bin/arch -arm64).
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { cpus, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const option = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : fallback; };
const timeoutMs = Number(option('timeout', 600)) * 1000;
const { jsonEqual } = await import(path.join(ROOT, 'js/adapter/livesnap/equal.js'));
const { playExample } = await import(path.join(ROOT, 'tools/p2/browser-play.mjs'));

// ---- the example's input, prepared as phase2/run-example.mjs main() prepares it ----
const kit = (rel) => path.join(ROOT, 'phase2', rel);
const example = JSON.parse(readFileSync(kit('example/session.json'), 'utf8'));

/** A module named by its kit directory ({ source }): module.json and its .mjs files (run-example.mjs loadModule()). */
function moduleFiles({ id, entry, source }) {
    const files = {};
    const walk = (dir, prefix) => {
        for (const name of readdirSync(dir).sort((a, b) => a.localeCompare(b))) {
            const rel = `${prefix}${name}`;
            if (statSync(path.join(dir, name)).isDirectory()) walk(path.join(dir, name), `${rel}/`);
            else if (name.endsWith('.mjs') || rel === 'module.json') files[rel] = readFileSync(path.join(dir, name), 'utf8');
        }
    };
    walk(kit(source), '');
    return { id, entry, files };
}
const records = {};
for (const name of new Set([...example.segments.map((s) => s.load?.record), ...(example.checkpoints ?? []).map((c) => c.record)].filter(Boolean))) {
    records[name] = JSON.parse(readFileSync(kit(`example/${name}`), 'utf8'));
}
const input = {
    segments: example.segments.map((segment) => {
        const config = segment.config ?? records[segment.load.record].config;
        return {
            config: config.jsModules ? { ...config, jsModules: config.jsModules.map((m) => (Object.hasOwn(m, 'files') ? m : moduleFiles(m))) } : config,
            load: segment.load?.record ?? null,
            keys: segment.keys,
        };
    }),
    checkpoints: (example.checkpoints ?? []).filter((c) => c.kind === 'export').map(({ boundary, record }) => ({ boundary, record })),
    records,
};

// ---- the judge's screen comparison (phase2/README.md; run-example.mjs screensEqual()): a row's text
// from "Version" onward is ignored, since the version banners differ by build ----
function versionColumn(row) {
    const text = row.map((cell) => cell.ch).join('');
    const match = /Version\s+\d+\.\d+\.\d+/.exec(text);
    return match ? [...text.slice(0, match.index)].length : -1;
}
const screensEqual = (ours, theirs) => jsonEqual(ours, theirs) || (jsonEqual(ours.cursor, theirs?.cursor) && ours.cells.every((row, r) => {
    const col = versionColumn(row);
    return jsonEqual(row, theirs.cells[r]) || (col >= 0 && versionColumn(theirs.cells[r]) === col && jsonEqual(row.slice(0, col), theirs.cells[r].slice(0, col)));
}));

const failures = [];
const fail = (text) => { failures.push(text); console.log(`FAIL ${text}`); };

// ---- 1. Node ----
let started = Date.now();
const node = await playExample(await import(path.join(ROOT, 'phase2-adapter.mjs')), input);
console.log(`node:    ${node.observations.length} observations, ${Object.keys(node.exports).length} exports in ${Date.now() - started} ms (segments ${node.ms.join(', ')} ms)`);
if (node.error) fail(`node: ${node.error.split('\n').slice(0, 3).join(' | ')}`);
const screens = node.observations.flatMap((o) => [...o.animationFrames, o.screen]);
const rng = node.observations.flatMap((o) => o.rng);
const screenDiffers = screens.findIndex((screen, i) => !screensEqual(screen, example.reference.screens[i]));
if (screens.length !== example.reference.screens.length || screenDiffers >= 0) fail(`node: screens differ from the reference (${screens.length} of ${example.reference.screens.length}, first at ${screenDiffers})`);
if (!jsonEqual(rng, example.reference.rng)) fail(`node: RNG differs from the reference (${rng.length} of ${example.reference.rng.length} calls)`);

// ---- 2. the browser, on a page served from the repository ----
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.lua': 'text/plain' };
let resolveResult;
const browserResult = new Promise((resolve) => { resolveResult = resolve; });
const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (request.method === 'POST' && url.pathname === '/__check/result') {
        const chunks = [];
        request.on('data', (chunk) => chunks.push(chunk));
        request.on('end', () => { response.end('ok'); resolveResult(JSON.parse(Buffer.concat(chunks).toString('utf8'))); });
        return;
    }
    if (url.pathname === '/__check/input.json') { response.setHeader('content-type', TYPES['.json']); response.end(JSON.stringify(input)); return; }
    const file = path.join(ROOT, decodeURIComponent(url.pathname));
    if (!file.startsWith(ROOT + path.sep) || !statSync(file, { throwIfNoEntry: false })?.isFile()) { response.statusCode = 404; response.end(); return; }
    response.setHeader('content-type', TYPES[path.extname(file)] ?? 'application/octet-stream');
    response.end(readFileSync(file));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const page = `http://127.0.0.1:${server.address().port}/tools/p2/browser-check.html`;

const chromePath = option('chrome', process.env.CHROME) ?? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'chromium', 'google-chrome']
    .find((candidate) => !candidate.startsWith('/') || statSync(candidate, { throwIfNoEntry: false }));
const profile = mkdtempSync(path.join(tmpdir(), 'browser-check-'));
started = Date.now();
const chromeArgs = ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-extensions', `--user-data-dir=${profile}`, page];
const underRosetta = process.platform === 'darwin' && process.arch === 'x64' && cpus()[0]?.model.startsWith('Apple');
const chrome = underRosetta ? spawn('/usr/bin/arch', ['-arm64', chromePath, ...chromeArgs], { stdio: 'ignore' }) : spawn(chromePath, chromeArgs, { stdio: 'ignore' });
const chromeExit = new Promise((resolve) => chrome.on('exit', (code) => resolve({ exited: code })));
chrome.on('error', (error) => resolveResult({ error: `starting ${chromePath}: ${error.message}`, observations: [], exports: {} }));
const timeout = new Promise((resolve) => setTimeout(() => resolve({ timedOut: true }), timeoutMs));
const browser = await Promise.race([browserResult, chromeExit, timeout]);
chrome.kill();
// Chrome writes its profile until it has exited: remove the directory after that
await Promise.race([chromeExit, new Promise((resolve) => setTimeout(resolve, 10000))]);
server.close();
rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

// ---- 3. the browser against Node ----
if (browser.timedOut) fail(`browser: no result in ${timeoutMs / 1000} s`);
else if (browser.exited !== undefined) fail(`browser: Chrome exited (${browser.exited}) before the page reported`);
else {
    console.log(`browser: ${browser.observations.length} observations, ${Object.keys(browser.exports).length} exports in ${Date.now() - started} ms (segments ${browser.ms?.join(', ')} ms; ${browser.userAgent ?? chromePath})`);
    if (browser.error) fail(`browser: ${browser.error.split('\n').slice(0, 3).join(' | ')}`);
    const differs = browser.observations.findIndex((o, i) => !jsonEqual(o, node.observations[i]));
    if (browser.observations.length !== node.observations.length || differs >= 0) fail(`browser: observations differ from Node's (${browser.observations.length} of ${node.observations.length}, first at ${differs})`);
    for (const boundary of Object.keys(node.exports)) {
        if (!jsonEqual(browser.exports[boundary], node.exports[boundary])) fail(`browser: the export at boundary ${boundary} differs from Node's`);
    }
}
console.log(failures.length ? `${failures.length} failures` : 'PASS: the browser plays the worked example exactly as Node does, and Node matches the reference');
process.exit(failures.length ? 1 : 0);
