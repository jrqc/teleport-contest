// tools/p2/adapter-check.mjs: kit recordings through phase2-adapter.mjs, key by key.
//
//   node tools/p2/adapter-check.mjs [--json] [--sandbox] [--rc-add LINE] SESSION.session.json|DIR ...
//
// --rc-add appends LINE to every segment's options file, for a line that must change nothing
// in an ordinary game (OPTIONS=mods:none: no module is installed, so none is enabled).
//
// --sandbox runs the check as the judge runs adapters (CLAUDE.md A.4): Node --permission,
// reads limited to package.json phase2.sources, phase2-adapter.mjs, package.json and phase2/
// (plus this tool and the session files), no writes, no child processes, no workers.
//
// Each segment is a createSession(config, { storage }) and one step(key) per key, as the judge
// drives it (one storage per session, shared by its segments). Every recorded step is compared
// with the observation at the same position: the screen (the recording's text decoded by
// js/phase2/screen.js, so this checks the engine, not the decoder: tests/phase2/adapter.test.mjs
// checks that against the kit's own cells), the cursor, the RNG calls without caller tags, and
// the animation frames. Also checked: every observation's shape, and that keys the recording
// never read (the game had ended) give phase 'terminal'.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const RNG_CALL = /^(?:rn2|rnd|rn1|rnl|rne|rnz|d)\(-?\d+(?:,-?\d+)?\)=-?\d+$/;
const args = process.argv.slice(2);
const json = args.includes('--json');
const rcAdd = args.includes('--rc-add') ? args[args.indexOf('--rc-add') + 1] : null;
const files = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--rc-add').flatMap((a) => (statSync(a).isDirectory()
    ? readdirSync(a).filter((f) => f.endsWith('.session.json')).sort().map((f) => path.join(a, f)) : [a]))
    .map((f) => path.resolve(f));

if (args.includes('--sandbox')) {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    const reads = [...pkg.phase2.sources, 'phase2-adapter.mjs', 'package.json', 'phase2', 'tools/p2/adapter-check.mjs']
        .map((p) => path.join(ROOT, p)).concat(files);
    const r = spawnSync(process.execPath, ['--permission', ...reads.map((p) => `--allow-fs-read=${p}`),
        fileURLToPath(import.meta.url), ...(json ? ['--json'] : []), ...(rcAdd ? ['--rc-add', rcAdd] : []), ...files], { stdio: 'inherit' });
    process.exit(r.status ?? 1);
}
const { createSession } = await import('../../phase2-adapter.mjs');
const { decodeScreen } = await import('../../js/phase2/screen.js');
const { InMemoryStorage } = await import('../../js/storage.js');

function shapeError(obs) {
    if (!['command', 'prompt', 'terminal'].includes(obs.phase)) return `phase ${obs.phase}`;
    if (!Number.isInteger(obs.turn) || obs.turn < 0) return `turn ${obs.turn}`;
    if (!Array.isArray(obs.rng) || obs.rng.some((c) => !RNG_CALL.test(c))) return 'rng format';
    for (const s of [obs.screen, ...obs.animationFrames]) {
        if (s.cells.length !== 24 || s.cells.some((r) => r.length !== 80)) return 'screen size';
        if (Object.keys(s).join() !== 'cells,cursor' || Object.keys(s.cursor).join() !== 'row,col,visible') return 'screen keys';
    }
    return null;
}

const expectedScreen = (step) => decodeScreen(step.screen ?? '', step.cursor[0], step.cursor[1]);

let total = { sessions: 0, pass: 0, screens: 0, screenOk: 0, rng: 0, rngOk: 0, frames: 0, framesOk: 0 };
for (const file of files) {
    const rec = JSON.parse(readFileSync(file, 'utf8'));
    const storage = new InMemoryStorage();   // one per session, shared by its segments
    const r = { name: path.basename(file), screens: 0, screenOk: 0, rng: 0, rngOk: 0, frames: 0, framesOk: 0, first: null, errors: [] };
    const t0 = Date.now();
    for (const [si, seg] of rec.segments.entries()) {
        const rc = seg.nethackrc ?? '';
        const config = { seed: seg.seed, datetime: seg.datetime, nethackrc: rcAdd ? `${rc}${rc && !rc.endsWith('\n') ? '\n' : ''}${rcAdd}\n` : rc };
        for (const k of ['tzOffset', 'configfile_path', 'unix_username']) if (seg[k] !== undefined) config[k] = seg[k];
        const keys = [...(seg.moves ?? '')];
        let opened;
        try { opened = await createSession(config, { storage }); } catch (e) { r.errors.push(`segment ${si}: ${e.message}`); break; }
        const obs = [opened.observation];
        try { for (const k of keys) obs.push(await opened.session.step(k)); } catch (e) { r.errors.push(`segment ${si} step ${obs.length}: ${e.stack}`); }
        await opened.session.close();
        for (const [i, o] of obs.entries()) {
            const bad = shapeError(o);
            if (bad) r.errors.push(`segment ${si} step ${i}: ${bad}`);
            const step = seg.steps[i];
            if (!step) { if (o.phase !== 'terminal') r.errors.push(`segment ${si} step ${i}: unrecorded key, phase ${o.phase}`); continue; }
            const want = expectedScreen(step);
            const frames = (step.animation_frames ?? []).map((f) => decodeScreen(f.screen ?? '', f.cursor[0], f.cursor[1]));
            const okScreen = isDeepStrictEqual(o.screen, want);
            const okRng = isDeepStrictEqual(o.rng, step.rng.filter((c) => !'<>^'.includes(c[0])).map((c) => c.replace(/ @ .*$/, '')));
            r.screens++; r.screenOk += okScreen;
            r.rng++; r.rngOk += okRng;
            r.frames += frames.length;
            r.framesOk += frames.filter((f, j) => isDeepStrictEqual(o.animationFrames[j], f)).length;
            if (o.animationFrames.length !== frames.length) r.errors.push(`segment ${si} step ${i}: ${o.animationFrames.length} frames, recorded ${frames.length}`);
            if ((!okScreen || !okRng) && !r.first) r.first = `segment ${si} step ${i}${okScreen ? '' : ' screen'}${okRng ? '' : ' rng'}`;
        }
        if (seg.steps.length > obs.length) r.errors.push(`segment ${si}: ${seg.steps.length} recorded steps, ${obs.length} observations`);
    }
    r.ms = Date.now() - t0;
    r.pass = !r.errors.length && !r.first && r.framesOk === r.frames;
    total.sessions++; total.pass += r.pass;
    for (const k of ['screens', 'screenOk', 'rng', 'rngOk', 'frames', 'framesOk']) total[k] += r[k];
    if (json) console.log(JSON.stringify(r));
    else console.log(`${r.pass ? 'ok  ' : 'FAIL'} ${r.name}  screens ${r.screenOk}/${r.screens}  rng-steps ${r.rngOk}/${r.rng}  frames ${r.framesOk}/${r.frames}  ${r.ms} ms${r.first ? '  first: ' + r.first : ''}${r.errors.length ? '\n     ' + r.errors.slice(0, 3).join('\n     ') : ''}`);
}
console.log(`${total.pass}/${total.sessions} sessions, screens ${total.screenOk}/${total.screens}, rng steps ${total.rngOk}/${total.rng}, frames ${total.framesOk}/${total.frames}`);
process.exitCode = total.pass === total.sessions ? 0 : 1;
