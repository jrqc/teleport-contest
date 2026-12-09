#!/usr/bin/env node
// tools/livesnap/import-check.mjs: the kit example's load segments (a record imported, then its
// keys) against the reference trace: each boundary's animation frames and screen, and the PRNG
// calls since the last.
// The reference rng is one list for the whole example; a segment's calls start after the
// calls of every boundary before it, counted by playing the launch segments here (the Quendor
// one with the module's files from phase2/extensions/, as phase2/run-example.mjs reads them).
//   node tools/livesnap/import-check.mjs [--segment N] [--show N]
import { example, kitRecord, withModuleFiles } from './lib.mjs';
import { InMemoryStorage } from '../../js/storage.js';

const arg = (name, fallback) => (process.argv.includes(name) ? Number(process.argv[process.argv.indexOf(name) + 1]) : fallback);
const only = arg('--segment', 0);
const show = arg('--show', 3);
const adapter = await import('../../phase2-adapter.mjs');
const { screens, rng } = example.reference;

const text = (screen) => screen.cells.map((row) => row.map((c) => c.ch).join('').trimEnd());
function screenDifference(ours, theirs) {
    for (let r = 0; r < 24; r++) {
        for (let c = 0; c < 80; c++) {
            const a = ours.cells[r][c], b = theirs.cells[r][c];
            if (a.ch !== b.ch || a.color !== b.color || a.attr !== b.attr) return `row ${r} col ${c}: ${JSON.stringify(a)} | reference ${JSON.stringify(b)}`;
        }
    }
    const [a, b] = [ours.cursor, theirs.cursor];
    return a.row === b.row && a.col === b.col && a.visible === b.visible ? null : `cursor ${JSON.stringify(a)} | reference ${JSON.stringify(b)}`;
}

let boundary = 0, call = 0, shown = 0, failed = 0;
const launches = new InMemoryStorage();
for (const [index, segment] of example.segments.entries()) {
    const number = index + 1;
    const check = only ? only === number : !!segment.load;   // --segment checks that one, a launch too
    let opened;
    if (segment.load) {
        const record = kitRecord(segment.load.record);
        try {
            opened = await adapter.importLivesnap(structuredClone(record), record.config, {});
        } catch (error) {
            if (check) { console.log(`segment ${number}: import failed: ${error.stack}`); failed++; }
            break;
        }
    } else {
        // the launches share one storage, as in phase2/run-example.mjs; an import starts with an empty one
        opened = await adapter.createSession(withModuleFiles(segment.config), { storage: launches });
    }
    const observations = [opened.observation];
    for (const key of segment.keys) observations.push(await opened.session.step(key));
    for (const observation of observations) {
        const expected = rng.slice(call, call + observation.rng.length);
        // the reference lists each boundary's animation frames, then its settled screen
        const frames = screens.slice(shown, shown + observation.animationFrames.length);
        const reference = screens[shown + observation.animationFrames.length];
        shown += observation.animationFrames.length + 1;
        if (check) {
            const frameDiff = observation.animationFrames.map((frame, i) => screenDifference(frame, frames[i])).findIndex((d) => d);
            if (frameDiff >= 0) { failed++; console.log(`  frame ${frameDiff + 1} of ${observation.animationFrames.length} before boundary ${boundary} differs`); }
            const screenDiff = screenDifference(observation.screen, reference);
            const rngDiff = observation.rng.findIndex((c, i) => c !== expected[i]);
            const status = !screenDiff && rngDiff < 0 ? 'ok' : 'DIFFERS';
            console.log(`segment ${number} boundary ${boundary} (${observation.phase}, ${observation.rng.length} calls): ${status}`);
            if (screenDiff) {
                failed++;
                console.log(`  screen: ${screenDiff}`);
                if (show) for (const [r, line] of text(observation.screen).entries()) if (line !== text(reference)[r]) console.log(`  ours ${r}: ${line}\n  ref  ${r}: ${text(reference)[r]}`);
            }
            if (rngDiff >= 0) {
                failed++;
                console.log(`  rng ${call + rngDiff}: ${observation.rng[rngDiff]} | reference ${expected[rngDiff]}`);
            }
        }
        boundary++;
        call += observation.rng.length;
    }
    await opened.session.close();
}
console.log(failed ? `${failed} differences` : 'all checked boundaries match');
