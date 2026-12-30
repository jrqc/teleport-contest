#!/usr/bin/env node
// tools/livesnap/variants.mjs: imports each of our exports rewritten in every way the format allows
// (tools/livesnap/rewrite.mjs), as a record from another writer may come, and checks that each
// variant imports as the record itself does.
//
// Each case plays a recipe (tools/livesnap/recipes.mjs) to a command boundary, at or after 60% of
// its last segment's keys (or the last boundary 40 keys before the game ends), exports there, and
// plays --then keys on: the original continuation. Then, in this process, one after another as
// the judge runs sessions:
//   - the record, as JSON text parsed again (as the judge hands a record over): the baseline
//     import, its engine state (lib.mjs dumpState), its re-export and its --then keys;
//   - each variant: it must pass tools/livesnap/schema.mjs, and its import must leave the engine
//     state, the import screen, the re-export (but for the process-local fields FIELDS.md names)
//     and every observation of the continuation equal to the baseline's; its import must not
//     write into the record it was given.
// Also printed: whether the baseline continuation equals the original game's (importdiff.mjs
// explains a difference there). --undo: every record with settings.historyEnabled set, and after
// each import's continuation the import-start undo check of tests/phase2/undo.test.mjs: a counted
// ^Z back to the import, the same keys again (each observation equal), then ^Z and #redo N to
// the end again.
//
// Usage: node tools/livesnap/variants.mjs [--kinds play,deep,...] [--n 2] [--seed 1] [--then 40]
//                                         [--variants explicit,...] [--undo] [--history 250]
// Exit status 1 when any variant differs.
import { InMemoryStorage } from '../../js/storage.js';
import { differences, dumpState, withModuleFiles } from './lib.mjs';
import { RECIPE_KINDS, recipe } from './recipes.mjs';
import { VARIANTS, rewrite } from './rewrite.mjs';
import { checkRecord } from './schema.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const n = Number(option('--n', 2)), first = Number(option('--seed', 1)), then = Number(option('--then', 40));
const kinds = option('--kinds', RECIPE_KINDS.join(',')).split(',');
const variants = option('--variants', VARIANTS.join(',')).split(',');
const undo = args.includes('--undo'), historyLimit = Number(option('--history', 250));

const adapter = await import('../../phase2-adapter.mjs');
const launch = (segment) => withModuleFiles({ seed: segment.seed, datetime: segment.datetime, tzOffset: segment.tzOffset ?? 0,
    nethackrc: segment.nethackrc, ...(segment.configfile_path ? { configfile_path: segment.configfile_path } : {}),
    ...(segment.jsModules ? { jsModules: segment.jsModules } : {}) });
const keysOf = (segment) => [...segment.moves.replace(/\r/g, '\n')];
const sameObservation = (a, b) => JSON.stringify([a.phase, a.screen, a.rng]) === JSON.stringify([b.phase, b.screen, b.rng]);
// FIELDS.md section 0: the fields a reload's second export may change, and a semantic comparison drops
const PROCESS_LOCAL = (r) => {
    const m = r.game.manifest;
    for (const k of ['gameId', 'generation', 'producer', 'integrity', 'meta', 'presentation']) delete m[k];
    delete m.checkpoint.inputSequence; delete m.checkpoint.turnSequence;
    delete r.game.parts.presentation;
    return r;
};

/**
 * Plays `rec` to the boundary at key `stop` of its last segment (null: the first at or after 60%
 * of its keys); { session, observation, at, keys, boundaries, ended } with the session still open.
 */
async function playTo(rec, stop) {
    const storage = new InMemoryStorage();
    const segments = rec.segments;
    for (const segment of segments.slice(0, -1)) {
        const { session } = await adapter.createSession(launch(segment), { storage });
        for (const key of keysOf(segment)) if ((await session.step(key)).phase === 'terminal') break;
        await session.close();
    }
    const last = segments.at(-1), keys = keysOf(last);
    const target = stop ?? Math.max(Math.ceil(keys.length * 0.6), (rec.scripted ?? 0) + 20);
    let { session, observation } = await adapter.createSession(launch(last), { storage });
    const boundaries = [];
    let at = 0;
    for (; at < keys.length; at++) {
        if (observation.phase === 'command') { boundaries.push(at); if (at >= target) break; }
        if (observation.phase === 'terminal') break;
        observation = await session.step(keys[at]);
    }
    return { session, observation, at, keys, boundaries, ended: observation.phase !== 'command' || at < target };
}

/** Imports `record` and plays `keys`: what it shows, its state and re-export; runs the undo check if asked. */
async function importAndPlay(record, config, keys) {
    const before = Object.isFrozen(record) ? null : JSON.stringify(record);
    const opened = await adapter.importLivesnap(record, { ...config, ...(undo ? { historyLimit } : {}) });
    const mutated = before !== null && JSON.stringify(record) !== before;
    const reexport = PROCESS_LOCAL(JSON.parse(JSON.stringify(await opened.session.exportLivesnap())));
    const state = await dumpState();
    const run = [];
    for (const key of keys) { const o = await opened.session.step(key); run.push(o); if (o.phase === 'terminal') break; }
    let undone = null;
    if (undo) undone = await undoCheck(opened.session, opened.observation, keys.slice(0, run.length), run);
    await opened.session.close();
    return { observation: opened.observation, mutated, reexport, state, run, undone };
}

/** Undo all the way back to the import, play the same keys again, then undo and #redo them: '' when all holds. */
async function undoCheck(session, start, keys, run) {
    const { iflags } = await import('../../js/nh/decl.js');
    const moves = run.filter((o) => o.phase === 'command').length;
    if (!iflags.undo) return 'skipped (the undo option is off)';
    if (!moves || run.at(-1).phase !== 'command') return 'skipped';
    const count = (k) => (iflags.num_pad ? 'n' : '') + k;
    const undoKey = !iflags.num_pad && iflags.num_pad_mode === 1 ? '\x19' : '\x1a';
    let o;
    for (const key of count(moves) + undoKey) o = await session.step(key);
    if (!sameObservation({ ...o, rng: [] }, { ...start, rng: [] })) return `${moves}^Z did not return to the import's screen`;
    for (const [i, key] of keys.entries()) {
        o = await session.step(key);
        if (!sameObservation(o, run[i])) return `the same keys again differ at key ${i + 1}`;
    }
    for (const key of `${count(moves)}${undoKey}#redo ${moves}\n`) o = await session.step(key);
    if (JSON.stringify(o.screen) !== JSON.stringify(run.at(-1).screen)) return `#redo ${moves} did not reach the last screen`;
    return '';
}

const verbose = args.includes('--verbose');
// state the C writes before every read, which follows the order the import saves the kept levels
// in (the record's member order): the level file name buffer and the last file's move count
// (tools/livesnap/importdiff.mjs lists both with the rest of such state)
const ORDER_SCRATCH = [/^decl\.gl\.lock$/, /^decl\.svo\.omoves$/];
const statePaths = (a, b) => {
    const differ = [];
    for (const [p, v] of a) if (!ORDER_SCRATCH.some((re) => re.test(p)) && b.get(p) !== v) differ.push(`${p}: ${String(v).slice(0, 60)} | ${String(b.get(p)).slice(0, 60)}`);
    for (const [p, v] of b) if (!a.has(p)) differ.push(`only in the variant's: ${p} ${String(v).slice(0, 60)}`);
    if (verbose) for (const line of differ.slice(0, 12)) console.log(`      ${line}`);
    return differ.length;
};

let cases = 0, failures = 0;
const summary = new Map(VARIANTS.map((v) => [v, { ok: 0, bad: 0 }]));
for (const kind of kinds) {
    for (let seed = first; seed < first + n; seed++) {
        const rec = recipe(kind, seed);
        let game = await playTo(rec, null);
        if (game.ended) {
            await game.session.close();
            const usable = game.boundaries.filter((b) => b + then <= game.at && b > (rec.scripted ?? 0));
            const stop = usable.at(-1) ?? game.boundaries.at(-1);
            if (stop === undefined) { console.log(`${kind} ${seed}: no command boundary`); continue; }
            game = await playTo(rec, stop);
        }
        let record;
        try {
            record = JSON.parse(JSON.stringify(await game.session.exportLivesnap()));
            // --undo: the history on in every import (UNDO.md's workloads start from one), as if the game had set the option
            if (undo) record.settings.historyEnabled = true;
        } catch (error) {
            console.log(`${kind} ${seed}: export refused: ${error.message.split('\n')[0]}`);
            await game.session.close();
            continue;
        }
        const rest = game.keys.slice(game.at, game.at + then);
        const original = [];
        for (const key of rest) { const o = await game.session.step(key); original.push(o); if (o.phase === 'terminal') break; }
        await game.session.close();
        // --undo: the continuation ends at its last command boundary, where a counted ^Z can be typed
        if (undo) original.length = rest.length = original.findLastIndex((o) => o.phase === 'command') + 1;
        cases++;
        const config = record.config;
        const counts = {};
        for (const part of Object.values(record.game.parts)) for (const [k, m] of Object.entries(part.entities ?? {})) counts[k] = (counts[k] ?? 0) + Object.keys(m).length;
        const base = await importAndPlay(JSON.parse(JSON.stringify(record)), config, rest);
        const k0 = base.run.findIndex((o, i) => !original[i] || !sameObservation(o, original[i]));
        console.log(`${kind} ${seed}: boundary at key ${game.at} of ${game.keys.length}, ${Object.keys(record.game.parts).length} parts, `
            + `${Object.entries(counts).map(([k, c]) => `${k} ${c}`).join(', ')}; baseline continuation ${k0 < 0 ? `equals the original (${base.run.length} keys)` : `DIFFERS from the original at key ${k0 + 1}`}`
            + `${base.mutated ? '; THE IMPORT WROTE INTO ITS RECORD' : ''}${undo ? `; undo ${base.undone || 'ok'}` : ''}`);
        if (base.mutated) failures++;
        for (const variant of variants) {
            const problems = [];
            let rewritten;
            try { rewritten = rewrite(record, variant, seed); } catch (error) { problems.push(`rewrite threw ${error.message}`); }
            const invalid = rewritten ? checkRecord(structuredClone(rewritten)) : [];
            if (invalid.length) problems.push(`invalid: ${invalid.slice(0, 2).map((p) => `${p.at} ${p.why}`).join('; ')}`);
            else if (rewritten) {
                try {
                    const got = await importAndPlay(rewritten, config, rest);
                    if (got.mutated) problems.push('the import wrote into its record');
                    if (JSON.stringify(got.observation.screen) !== JSON.stringify(base.observation.screen)) problems.push('import screen differs');
                    const paths = statePaths(base.state, got.state);
                    if (paths) problems.push(`state differs at ${paths} paths`);
                    const re = differences(got.reexport, base.reexport);
                    if (re.length) problems.push(`re-export differs at ${re.length} paths (${re.slice(0, 2).map(([p, a, b]) => `${p} ${JSON.stringify(a)?.slice(0, 50)} | ${JSON.stringify(b)?.slice(0, 50)}`).join('; ')})`);
                    const k = got.run.findIndex((o, i) => !base.run[i] || !sameObservation(o, base.run[i]));
                    if (k >= 0 || got.run.length !== base.run.length) problems.push(`continuation differs at key ${k + 1}`);
                    if (undo && got.undone !== base.undone) problems.push(`undo: ${got.undone || 'ok'} (baseline ${base.undone || 'ok'})`);
                } catch (error) { problems.push(`import threw ${error.message.split('\n')[0]}`); }
            }
            summary.get(variant)[problems.length ? 'bad' : 'ok']++;
            if (problems.length) { failures++; console.log(`  ${variant}: ${problems.join('; ')}`); }
        }
    }
}
console.log(`\n${cases} cases; ${[...summary].filter(([v]) => variants.includes(v)).map(([v, { ok, bad }]) => `${v} ${ok}/${ok + bad}`).join(', ')}`);
process.exitCode = failures ? 1 : 0;
