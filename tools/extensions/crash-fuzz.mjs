#!/usr/bin/env node
// tools/extensions/crash-fuzz.mjs: random games with an extension module, looking for crashes
// (owner, 2026-12-05: an exception ends a judged session).
//
// There is no reference to compare with: a case fails when the port itself goes wrong.
//   - createSession, step or close throws (a CTrap, a TypeError in the host, ...);
//   - a screen shows impossible()'s "Program in disorder!" or panic()'s "Suddenly, the dungeon collapses.";
//   - a case takes longer than --limit seconds (the judge allows 60 per session).
// An exception thrown by the module's own code (its first stack frame in a data: URL) is kept
// apart as a module failure: a module failure is a port failure only when the module was given
// a wrong value, which the summary's message shows. The kit's Quendor assumes, for one, that a
// grue is met only on its reservoir level (flood-dam-3): its monster_action listener reads the
// grue's home from api.state, which that level's builder sets, so a grue that ^G makes while
// the game holds no such level makes the module throw ("back is not iterable"). An undo of the
// teleport that built the level takes the level and that state back together, so whether the
// level exists is read from the game as it stands (after undos and restores): a case summons a
// grue only while Quendor's state holds grue_home.
// Each case is the kit's extension game (phase2/example/session.json, segment 3: debug mode,
// mods:quendor) with its own seed, its character creation keys, then random actions:
//   - a level teleport (^V, the level menu) to a random level of the module's branch;
//   - #levelchange to a random experience level;
//   - a wish (^W) for one of the module's object types or a native object a module hook sees
//     (keys, wands, tools), and a summon (^G) of one of its monster types;
//   - ^T, ^F, undo (^Z) and #redo;
//   - a save (S y), after which a new session on the same storage restores the game;
//   - one command of tools/fuzz/gen.mjs's grammar (moves, apply, kick, open, close, #force, ...).
// Everything but the level menu's letter is a function of the case seed; the letter is read
// from the menu as shown, so a case replays exactly.
//
// With --heroes, each case plays one of HEROES (role, race, gender, alignment) by its seed, the
// pet left as the role's (no pettype:none) in every other case: the module meets other roles'
// gear, a Rogue's or an Archeologist's tools, and a pet that follows the hero and fights.
//
// Usage: node tools/extensions/crash-fuzz.mjs [--n 100] [--seed 1] [--actions 120] [--jobs 5]
//                                             [--limit 50] [--out DIR] [--case SEED] [--heroes]
// Output: DIR (default results/extension-fuzz/<timestamp>/): summary.md, summary.json. With
// --case, the case's report (every key typed, the error, the last top lines) on stdout.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { play, rng } from '../fuzz/gen.mjs';
import { InMemoryStorage } from '../../js/storage.js';
import { moduleStates } from '../../js/adapter/extensions/persistence.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const option = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : fallback; };

const example = JSON.parse(readFileSync(path.join(ROOT, 'phase2/example/session.json'), 'utf8'));
const game = example.segments[2];
const CREATION = game.keys.slice(0, 6);

/** A module of the kit (phase2/<source>) as the launch config carries it: its .mjs files and module.json. */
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
    return { id: record.id, entry: record.entry, files, dir };
}
const modules = game.config.jsModules.map(moduleTree);

/** The names a case uses: the branch's levels as the level menu shows them, the module's object and monster names. */
async function moduleNames() {
    const levels = [], objects = [], monsters = [];
    for (const { dir, entry } of modules) {
        const { content, definition } = await import(pathToFileURL(path.join(dir, entry)).href);
        for (const level of definition?.levels ?? []) levels.push(level.displayName ?? level.id);
        for (const object of content?.objects ?? []) objects.push(object.name);
        for (const monster of content?.monsters ?? []) monsters.push(monster.name);
    }
    return { levels, objects, monsters };
}

// Quendor's grue, and whether the game as it stands holds the reservoir level its listener needs (see above)
const GRUE = 'grue';
const grueHasHome = () => moduleStates.get('quendor')?.get('grue_home') != null;

const NATIVE_WISHES = ['skeleton key', 'lock pick', 'credit card', 'wand of striking', 'wand of opening',
    'wand of locking', 'wand of digging', 'wand of fire', 'wand of cold', 'wand of probing', 'pick-axe',
    'scroll of magic mapping', 'potion of levitation', 'tinning kit', 'magic whistle', 'bag of holding'];

/**
 * A case's actions: { keys } typed as they come (one command of the grammar, which may answer a
 * prompt still open), { keys, fresh } typed at a command (prompts escaped first), and { level }
 * for a teleport to a branch level by the menu.
 */
function actions(seed, count, names) {
    const r = rng(seed);
    const list = [];
    for (let i = 0; i < count; i++) {
        list.push(r.wpick([
            [10, () => ({ level: r.pick(names.levels) })],
            [3, () => ({ keys: `#levelchange\n${1 + r.int(14)}\n`, fresh: true })],
            [6, () => ({ keys: `\x17${r.pick(names.objects)}\n`, fresh: true })],
            [4, () => ({ keys: `\x17${r.pick(NATIVE_WISHES)}\n`, fresh: true })],
            [4, () => {
                const monster = r.pick(names.monsters);
                return { keys: `\x07${monster}\n`, fresh: true, monster };
            }],
            [3, () => ({ keys: `\x14${r.pick(['.', 'hhh.', 'llll.', 'jj.', 'kk.', '<', '>', '_'])}`, fresh: true })],
            [2, () => ({ keys: '\x06', fresh: true })],
            [3, () => ({ keys: '\x1a', fresh: true })],
            [2, () => ({ keys: '#redo\n', fresh: true })],
            [1, () => ({ save: true, fresh: true })],
            [62, () => ({ keys: play(r, 1) })],
        ])());
    }
    return list;
}

/** The characters --heroes plays, each a combination character creation accepts. */
const HEROES = ['Rogue,race:orc,gender:male,align:chaotic', 'Archeologist,race:dwarf,gender:female,align:lawful',
    'Wizard,race:elf,gender:male,align:chaotic', 'Samurai,race:human,gender:female,align:lawful',
    'Tourist,race:human,gender:male,align:neutral', 'Healer,race:gnome,gender:female,align:neutral',
    'Caveman,race:dwarf,gender:male,align:lawful', 'Priest,race:human,gender:female,align:neutral',
    'Knight,race:human,gender:male,align:lawful'];
const heroes = process.argv.includes('--heroes');

/** The kit game's options, or with --heroes the case's character and, every other case, a pet. */
function nethackrc(seed) {
    if (!heroes) return game.config.nethackrc;
    const rc = game.config.nethackrc.replace(/OPTIONS=role:[^\n]*/, `OPTIONS=role:${HEROES[seed % HEROES.length]}`);
    return seed % 2 ? rc.replace(',pettype:none', '') : rc;
}

const rows = (observation) => observation.screen.cells.map((row) => row.map((cell) => cell.ch).join(''));
// impossible()'s second line, and panic()'s (end.c)
const TROUBLE = /Program in disorder|Suddenly, the dungeon collapses/;

/** Plays one case in this process; returns its report. */
async function runCase(seed, count, limitSeconds) {
    const names = await moduleNames();
    const { createSession } = await import(pathToFileURL(path.join(ROOT, 'phase2-adapter.mjs')).href);
    const config = { ...game.config, nethackrc: nethackrc(seed), seed: rng(seed ^ 0x5eed).int(2 ** 31), jsModules: modules.map(({ id, entry, files }) => ({ id, entry, files })) };
    const report = { seed, engineSeed: config.seed, keys: '', steps: 0, restores: 0, ended: false, failure: null, topLines: [], ms: 0 };
    const storage = new InMemoryStorage();
    const started = Date.now();
    let session = null, observation = null;
    const step = async (key) => {
        report.keys += key;
        report.steps++;
        observation = await session.step(key);
        const screen = rows(observation);
        const top = screen[0].trim();
        if (top) report.topLines = [...report.topLines.slice(-7), top];
        const trouble = screen.find((row) => TROUBLE.test(row));
        if (trouble && !report.failure) report.failure = { kind: 'impossible', message: report.topLines.join(' | ') };
        if (Date.now() - started > limitSeconds * 1000) throw Object.assign(new Error(`over ${limitSeconds} s`), { kind: 'time' });
        return observation;
    };
    const running = () => observation.phase !== 'terminal';
    /** Dismisses --More-- (a key other than space would be lost there); with `fresh`, also escapes open prompts. */
    const settle = async (fresh) => {
        for (let i = 0; i < 30 && running(); i++) {
            if (rows(observation).some((row) => row.includes('--More--'))) await step(' ');
            else if (fresh && observation.phase === 'prompt') await step('\x1b');
            else return;
        }
    };
    /** ^V's level menu: page by page, the entry naming `level`; Esc when there is none. */
    const teleport = async (level) => {
        for (const key of '\x16?\n') await step(key);
        for (let page = 0; page < 4 && running(); page++) {
            const pattern = new RegExp(`(?:^|\\s)(\\w) - +${level.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: \\d+`);
            const entry = rows(observation).map((row) => pattern.exec(row)).find(Boolean);
            if (entry) return step(entry[1]);
            if (!rows(observation).some((row) => /\(\d+ of \d+\)/.test(row))) break;
            await step('>');
        }
        await step('\x1b');
        await step('\x1b');
    };
    /** S y: the game is saved and ends; a new session on the same storage restores it. */
    const saveAndRestore = async () => {
        await step('S');
        if (observation.phase === 'prompt') await step('y');
        await settle(false);
        if (running()) return;   // not saved (a prompt took the keys)
        await session.close();
        report.keys += '|restore|';
        ({ session, observation } = await createSession(config, { storage }));
        report.restores++;
    };
    try {
        ({ session, observation } = await createSession(config, { storage }));
        for (const key of CREATION) await step(key);
        for (const action of actions(seed, count, names)) {
            await settle(action.fresh || action.level);
            if (!running()) break;
            if (action.monster === GRUE && !grueHasHome()) continue;
            if (action.level) await teleport(action.level);
            else if (action.save) await saveAndRestore();
            else for (const key of action.keys) {
                await step(key);
                if (!running()) break;
            }
        }
        report.ended = observation.phase === 'terminal';
        await session.close();
    } catch (error) {
        const stack = String(error?.stack ?? error).split('\n');
        const inModule = stack.find((line) => /^\s+at /.test(line))?.includes('data:text/javascript');
        report.failure = { kind: error.kind ?? (inModule ? 'module' : 'exception'), message: stack.slice(0, 12).map((line) => line.slice(0, 300)).join('\n') };
    }
    report.ms = Date.now() - started;
    return report;
}

/** One case in a child process (fresh module state; a hang is killed): its report. */
function childCase(seed, count, limitSeconds) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--case', String(seed), '--actions', String(count), '--limit', String(limitSeconds), '--json', ...(heroes ? ['--heroes'] : [])],
            { stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '', err = '';
        child.stdout.on('data', (data) => { out += data; });
        child.stderr.on('data', (data) => { err += data; });
        const timer = setTimeout(() => child.kill('SIGKILL'), (limitSeconds + 60) * 1000);
        child.on('close', (code) => {
            clearTimeout(timer);
            try {
                resolve(JSON.parse(out));
            } catch {
                resolve({ seed, failure: { kind: 'child', message: `exit ${code}: ${err.slice(-2000)}` } });
            }
        });
    });
}

const count = Number(option('actions', 120));
const limitSeconds = Number(option('limit', 50));

/** --case: one case, reported on stdout (as JSON with --json, for the batch's child processes). */
async function reportCase(seed) {
    const report = await runCase(seed, count, limitSeconds);
    if (process.argv.includes('--json')) {
        // a pipe takes a long write in parts: exit once it is all out
        process.stdout.write(JSON.stringify(report), () => process.exit(0));
        return;
    }
    console.log(`case ${report.seed} (engine seed ${report.engineSeed}): ${report.steps} keys, ${report.ms} ms, ${report.ended ? 'game ended' : 'game running'}`);
    console.log(`keys: ${JSON.stringify(report.keys)}`);
    console.log(`last top lines:\n  ${report.topLines.join('\n  ')}`);
    console.log(report.failure ? `FAIL (${report.failure.kind}):\n${report.failure.message}` : 'ok');
    process.exit(0);
}

/** A batch of cases, `jobs` child processes at a time; the summary in `out`. */
async function runBatch() {
    const n = Number(option('n', 100));
    const first = Number(option('seed', 1));
    const jobs = Number(option('jobs', 5));
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '');
    const out = option('out', path.join(ROOT, 'results/extension-fuzz', stamp));
    const seeds = Array.from({ length: n }, (_, i) => first + i);
    const reports = [];
    let next = 0;
    await Promise.all(Array.from({ length: jobs }, async () => {
        while (next < seeds.length) {
            const seed = seeds[next++];
            const report = await childCase(seed, count, limitSeconds);
            reports.push(report);
            if (report.failure) process.stderr.write(`case ${seed}: ${report.failure.kind}: ${report.failure.message.split('\n')[0]}\n`);
        }
    }));
    reports.sort((a, b) => a.seed - b.seed);
    const failed = reports.filter((report) => report.failure && report.failure.kind !== 'module');
    const moduleFailed = reports.filter((report) => report.failure?.kind === 'module');
    // failures by kind and first line, each with its cases
    const groups = new Map();
    for (const { seed, failure } of [...failed, ...moduleFailed]) {
        const key = `${failure.kind}: ${failure.message.split('\n')[0]}`;
        groups.set(key, [...(groups.get(key) ?? []), seed]);
    }
    const lines = [
        `# Extension crash fuzz ${stamp}`, '',
        `${reports.length} cases (seeds ${first}..${first + n - 1}, ${count} actions each): ${reports.length - failed.length - moduleFailed.length} pass, `
            + `${failed.length} fail, ${moduleFailed.length} module failures; ${reports.filter((report) => report.ended).length} games ended; `
            + `${reports.reduce((sum, report) => sum + (report.steps ?? 0), 0)} keys; ${reports.reduce((sum, report) => sum + (report.restores ?? 0), 0)} restores; `
        + `slowest ${Math.max(...reports.map((report) => report.ms ?? 0))} ms`, '',
        ...[...groups].map(([key, seeds]) => `- ${key}: ${seeds.length} cases (${seeds.slice(0, 8).join(', ')}${seeds.length > 8 ? ', ...' : ''}); `
            + `replay: node tools/extensions/crash-fuzz.mjs --case ${seeds[0]} --actions ${count}`),
    ];
    mkdirSync(out, { recursive: true });
    writeFileSync(path.join(out, 'summary.md'), lines.join('\n') + '\n');
    writeFileSync(path.join(out, 'summary.json'), JSON.stringify(reports.map(({ keys, ...rest }) => rest), null, 1));
    console.log(lines.join('\n'));
    console.log(out);
}

if (option('case', null) !== null) await reportCase(Number(option('case')));
else await runBatch();
