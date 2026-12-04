#!/usr/bin/env node
// tools/p2/play.mjs: play keys from a launch config of the kit example (phase2/example/
// session.json) through phase2-adapter.mjs, and print the screens. For exploring what the
// modules do (M2): there is no reference beyond the kit's own keys, so this checks nothing.
//
//   node tools/p2/play.mjs [--segment N] [--prefix K] [--keys TEXT] [--all]
//
// The game is segment N's (default 3, the Quendor game): its first K keys (default all), then
// TEXT, where \n, \e and ^X (a control key) are read as keys. It prints the last screen, or
// with --all every observation's screen, each with the phase, the turn and the RNG count.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib.mjs';

const option = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : fallback; };
const example = JSON.parse(readFileSync(path.join(ROOT, 'phase2/example/session.json'), 'utf8'));
const segment = example.segments[Number(option('segment', 3)) - 1];
if (!segment?.config) { console.error('that segment has no launch config (it is an import)'); process.exit(2); }

/** A module given as { source }, read as the kit's runner reads it: module.json and the .mjs files. */
function moduleTree(record) {
    if (record.files) return record;
    const dir = path.join(ROOT, 'phase2', record.source);
    const files = {};
    const walk = (sub) => {
        for (const name of readdirSync(path.join(dir, sub)).sort()) {
            const relative = sub ? `${sub}/${name}` : name;
            if (statSync(path.join(dir, relative)).isDirectory()) walk(relative);
            else if (name.endsWith('.mjs') || relative === 'module.json') files[relative] = readFileSync(path.join(dir, relative), 'utf8');
        }
    };
    walk('');
    return { id: record.id, entry: record.entry, files };
}

/** The keys TEXT names: \n is Enter, \e Escape, ^X the control key of X. */
function keysOf(text) {
    const keys = [];
    for (let i = 0; i < text.length; i++) {
        if (text[i] === '\\' && text[i + 1] === 'n') keys.push('\n'), i++;
        else if (text[i] === '\\' && text[i + 1] === 'e') keys.push('\x1b'), i++;
        else if (text[i] === '^' && i + 1 < text.length) keys.push(String.fromCharCode(text.charCodeAt(++i) & 0x1f));
        else keys.push(text[i]);
    }
    return keys;
}

const printScreen = (observation, label) => {
    const { cells, cursor } = observation.screen;
    console.log(`--- ${label}: phase ${observation.phase}, turn ${observation.turn}, ${observation.rng.length} RNG calls, cursor ${cursor.row},${cursor.col}`);
    for (const row of cells) console.log(row.map((cell) => cell.ch).join('').trimEnd());
};

const config = { ...segment.config };
if (config.jsModules) config.jsModules = config.jsModules.map(moduleTree);
const prefix = segment.keys.slice(0, Number(option('prefix', segment.keys.length)));
const keys = [...prefix, ...keysOf(option('keys', ''))];
const { createSession } = await import('../../phase2-adapter.mjs');
const { session, observation: first } = await createSession(config);
let observation = first;
if (process.argv.includes('--all')) printScreen(observation, 'start');
for (const [i, key] of keys.entries()) {
    observation = await session.step(key);
    if (process.argv.includes('--all')) printScreen(observation, `key ${i + 1} ${JSON.stringify(key)}`);
}
if (!process.argv.includes('--all')) printScreen(observation, `after ${keys.length} keys`);
await session.close();
