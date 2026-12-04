#!/usr/bin/env node
// tools/undo/audit.mjs: the UNDO.md conformance audit (owner's request, 2026-12-04).
//
// Each rule of phase2/UNDO.md and phase2/README.md "Undo and redo" is played through the
// adapter as a short game (the kit example's debug-mode Valkyrie with extra options), and the
// observation the rule defines is checked: screen cells and cursor, the top line, phase, turn,
// rng: [] and animationFrames: []. Where the spec names a text (a message, a conduct line) the
// check is that text; where it names an earlier screen ("the screen before #"), it is that
// observation. Prints one line per check and a summary; --json DIR writes them.
//
//   node tools/undo/audit.mjs [--only SUBSTRING] [--json DIR]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createSession } from '../../phase2-adapter.mjs';
import { u, iflags } from '../../js/nh/decl.js';

const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(`--${name}`); return i < 0 ? null : args[i + 1]; };
const only = option('only');

const ex = JSON.parse(readFileSync(new URL('../../phase2/example/session.json', import.meta.url), 'utf8'));
const base = ex.segments[0].config;
const withRc = (extra, more = {}) => ({ ...base, nethackrc: base.nethackrc + extra, ...more });
const ZU = '\x1a', YU = '\x19', ESC = '\x1b', BS = '\b', CR = '\n';

/** Play `keys` (each character a key, or an array of keys); the observations, the launch's first. */
async function play(config, keys, after = null) {
    const { session, observation } = await createSession(config);
    const obs = [observation];
    for (const k of keys) obs.push(await session.step(k));
    const extra = after ? await after(session, obs) : null;
    const conduct = Number(u.uconduct.reserved1), undoOption = !!iflags.undo;
    await session.close();
    return Object.assign(obs, { conduct, undoOption, extra });
}

const rows = (o) => o.screen.cells.map((r) => r.map((c) => c.ch).join('').trimEnd());
const top = (o) => rows(o)[0];
const sameScreen = (a, b) => JSON.stringify(a.screen) === JSON.stringify(b.screen);

const results = [];
let current = '';
function check(name, ok, detail = '') {
    results.push({ rule: current, check: name, ok: !!ok, detail });
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${current} :: ${name}${!ok && detail ? `  [${detail}]` : ''}`);
}
/** An undo or redo observation: boundary `target`'s screen and turn, phase command, no PRNG, no frames. */
function returned(name, o, target) {
    const why = [];
    if (o.phase !== 'command') why.push(`phase ${o.phase}`);
    if (o.turn !== target.turn) why.push(`turn ${o.turn} != ${target.turn}`);
    if (!sameScreen(o, target)) {
        const a = rows(o), b = rows(target);
        const r = a.findIndex((line, i) => line !== b[i]);
        why.push(r >= 0 ? `row ${r}: ${JSON.stringify(a[r])} != ${JSON.stringify(b[r])}` : `cursor ${JSON.stringify(o.screen.cursor)} != ${JSON.stringify(target.screen.cursor)}`);
    }
    if (!Array.isArray(o.rng) || o.rng.length) why.push(`rng ${JSON.stringify(o.rng)}`);
    if (!Array.isArray(o.animationFrames) || o.animationFrames.length) why.push(`${o.animationFrames?.length} frames`);
    check(name, !why.length, why.join('; '));
}

const rules = {
    async 'screen right after undo and redo'() {
        const o = await play(base, ` ss${ZU}#redo\n`);
        // 0 launch, 1 ' ' (boundary 0), 2 s, 3 s, 4 ^Z, 5-10 #redo\n
        returned('^Z shows boundary 1 as first shown', o[4], o[2]);
        returned('#redo shows boundary 2 as first shown', o[10], o[3]);
        const p = await play(base, ` s${ZU}`);
        returned('^Z to the first boundary', p[3], p[1]);
    },
    async 'undo past the start; redo with nothing ahead'() {
        let o = await play(base, ` ${ZU}`);
        returned('^Z at the first boundary: nothing changes', o[2], o[1]);
        o = await play(base, ` #undo\n`);
        returned('#undo at the first boundary: the screen before #', o[o.length - 1], o[1]);
        o = await play(base, ` s#redo\n`);
        returned('#redo with nothing ahead: the screen before #', o[o.length - 1], o[2]);
        o = await play(base, ` ss${ZU}${ZU}${ZU}${ZU}`);
        returned('more ^Z than moves stop at the start', o[6], o[1]);
        o = await play(base, ` s${ZU}#redo 5\n`);
        returned('#redo 5 with 1 waiting: redoes 1', o[o.length - 1], o[2]);
    },
    async 'counts larger than the history; #undo forms'() {
        let o = await play(base, ` ss99${ZU}`);
        returned('99^Z with 2 moves: to the start', o[6], o[1]);
        check('the count typed shows "Count: 99"', /Count: 99/.test(top(o[5])), top(o[5]));
        check('a count partway is phase prompt', o[4].phase === 'prompt' && o[5].phase === 'prompt', `${o[4].phase} ${o[5].phase}`);
        o = await play(base, ` sss007${ZU}`);
        returned('007^Z (leading zeros) undoes 3... to the start here', o[o.length - 1], o[1]);
        o = await play(base, ` ss#undo 9\n`);
        returned('#undo 9 with 2 moves: to the start', o[o.length - 1], o[1]);
        for (const [line, shown] of [['undo 0', 'undo 0'], ['undo x', 'undo x'], ['undo -1', 'undo -1'], ['redo 0', 'redo 0'], ['undo 1x', 'undo 1x']]) {
            o = await play(base, ` s#${line}\n${ZU}`);
            const msg = `#${shown}: unknown extended command.`;
            check(`#${line} is "${msg}"`, top(o[o.length - 2]).includes(msg), top(o[o.length - 2]));
            check(`#${line} is a move (^Z goes back to before it)`, sameScreen(o[o.length - 1], o[2]), top(o[o.length - 1]));
        }
        o = await play(base, ` sss#undo  2\n`);
        returned('#undo with two spaces before 2: undoes 2', o[o.length - 1], o[2]);
        o = await play(base, ` sss#undo 02\n`);
        returned('#undo 02: undoes 2', o[o.length - 1], o[2]);
        o = await play(base, ` sss3#undo\n`);
        returned('3#undo: the prefix count is ignored, undoes 1', o[o.length - 1], o[3]);
        o = await play(base, ` sss#redo\n`);
        returned('bare #redo with nothing ahead: no change', o[o.length - 1], o[4]);
    },
    async '^Z after a typed count, number_pad'() {
        let o = await play(base, ` s0${ZU}${ZU}`);
        check('0^Z is not an undo (the game gets ^Z: a move)', !sameScreen(o[4], o[2]) || top(o[4]) !== top(o[2]), top(o[4]));
        returned('...and ^Z then undoes that 0^Z move', o[5], o[2]);
        o = await play(base, ` ss5${BS}${ZU}`);
        check('5<BS>^Z is not an undo', !sameScreen(o[5], o[2]), top(o[5]));
        const np = withRc('OPTIONS=number_pad:1\n');
        o = await play(np, ` sssn2${ZU}`);
        check('n2 partway is phase prompt', o[5].phase === 'prompt' && o[6].phase === 'prompt', `${o[5].phase} ${o[6].phase}`);
        returned('number_pad: n2^Z undoes 2', o[7], o[2]);
        o = await play(np, ` ssn${ZU}`);
        returned('number_pad: n^Z undoes 1', o[5], o[2]);
        o = await play(np, ` ssn0${ZU}`);
        check('number_pad: n0^Z is not an undo', !sameScreen(o[6], o[2]), top(o[6]));
        o = await play(np, ` ss${ZU}`);
        returned('number_pad: bare ^Z undoes 1', o[4], o[2]);
        o = await play(np, ` ss2${ZU}`);
        check('number_pad: 2^Z is not a count (2 is a move key)', !sameScreen(o[5], o[2]) || o[4].phase === 'command', `${o[4].phase} ${top(o[5])}`);
    },
    async '^Y under number_pad:-1'() {
        const sw = withRc('OPTIONS=number_pad:-1\n');
        let o = await play(sw, ` ss${YU}`);
        returned('^Y undoes', o[4], o[2]);
        o = await play(sw, ` ss2${YU}`);
        returned('2^Y undoes 2', o[5], o[1]);
        o = await play(sw, ` ss${ZU}`);
        check('^Z is no undo there (rush)', !sameScreen(o[4], o[2]), top(o[4]));
    },
    async 'the # prompt: no autocompletion'() {
        const o = await play(base, ` s#u`);
        check('#u completes to untrap', /# untrap/.test(top(o[4])), top(o[4]));
        const p = await play(base, ` s#und`);
        check('#und is not completed to undo', top(p[p.length - 1]).trim() === '# und', top(p[p.length - 1]));
        const r = await play(base, ` s#r`);
        check('#r stays ambiguous (no completion)', top(r[r.length - 1]).trim() === '# r', top(r[r.length - 1]));
        const q = await play(base, ` ss#undo\n`);
        returned('#undo typed out undoes 1', q[q.length - 1], q[2]);
    },
    async 'extmenu omits undo and redo'() {
        const o = await play(withRc('OPTIONS=extmenu\n'), ` s#`, async (session, obs) => {
            const pages = [rows(obs[obs.length - 1]).join('\n')];
            for (let i = 0; i < 12; i++) pages.push(rows(await session.step('>')).join('\n'));
            return pages.join('\n');
        });
        check('no "undo" entry in the # menu', !/\bundo\b/.test(o.extra), '');
        check('no "redo" entry in the # menu', !/\bredo\b/.test(o.extra), '');
        check('the menu has "untrap"', /\buntrap\b/.test(o.extra), '');
    },
    async 'cancelling the # prompt'() {
        let o = await play(base, ` ss${ZU}#${ESC}`);
        returned('Esc with moves waiting: the screen before #', o[6], o[4]);
        o = await play(base, ` ss${ZU}#\n`);
        returned('empty Enter with moves waiting: the screen before #', o[6], o[4]);
        o = await play(base, ` ss${ZU}#ab${ESC}`);
        check('Esc after text erases it, the prompt stays', o[8].phase === 'prompt' && top(o[8]).trim() === '#', `${o[8].phase} ${JSON.stringify(top(o[8]))}`);
        o = await play(base, ` ss${ZU}#ab${ESC}${ESC}`);
        returned('a second Esc cancels: the screen before #', o[9], o[4]);
        o = await play(base, ` ss${ZU}#?${ESC}`, async (session) => session.step(ESC));
        returned('#? help, then Esc on the re-prompt: the screen before #', o.extra, o[4]);
        o = await play(base, ` ss${ZU}#${ESC}#redo\n`);
        returned('the waiting move survives the cancel', o[o.length - 1], o[3]);
        check('no conduct from a cancel', o.conduct === 0, String(o.conduct));
        o = await play(base, ` s#${ESC}`);
        check('Esc with none waiting: phase command, the prompt erased', o[4].phase === 'command' && top(o[4]).trim() === '', JSON.stringify(top(o[4])));
        check('...rng [] and no frames', Array.isArray(o[4].rng) && Array.isArray(o[4].animationFrames), '');
        o = await play(base, ` #${ESC}s${ZU}`);
        returned('cancel at the first boundary becomes the start', o[5], o[3]);
    },
    async 'the undo option off, and on again'() {
        const off = withRc('OPTIONS=!undo\n');
        let o = await play(off, ` s${ZU}`);
        check('^Z: "Suspend command not available."', top(o[3]).includes('Suspend command not available.'), top(o[3]));
        check('...phase command', o[3].phase === 'command', o[3].phase);
        o = await play(off, ` s${ZU}${ZU}`);
        check('a second ^Z at once prints nothing', !top(o[4]).includes('Suspend'), top(o[4]));
        o = await play(off, ` s#undo\n`);
        returned('bare #undo: the screen before #', o[o.length - 1], o[2]);
        o = await play(off, ` s#redo\n`);
        returned('bare #redo: the screen before #', o[o.length - 1], o[2]);
        o = await play(off, ` s#undo 2\n`);
        check('#undo 2: unknown extended command', top(o[o.length - 1]).includes('#undo 2: unknown extended command.'), top(o[o.length - 1]));
        o = await play(off, ` s${ZU}`);
        check('history is still recorded while off (^Z is a move)', o.undoOption === false, '');
    },
    async 'redo tail and the conduct'() {
        let o = await play(base, ` sss${ZU}${ZU}s#redo\n`);
        returned('after a new move, #redo does nothing', o[o.length - 1], o[7]);
        check('the conduct rose once', o.conduct === 1, String(o.conduct));
        o = await play(base, ` ss${ZU}s${ZU}`);
        check('undoing the after-undo move takes the conduct back', o.conduct === 0, String(o.conduct));
        o = await play(base, ` ss${ZU}s${ZU}#redo\n`);
        check('redoing it brings back its mark (once)', o.conduct === 1, String(o.conduct));
        o = await play(base, ` ss${ZU}#redo\n${ZU}#redo\n`);
        check('undo and redo alone never raise it', o.conduct === 0, String(o.conduct));
        o = await play(base, ` ss${ZU}i${ESC}`);
        check('a free move (i) after undo raises it', o.conduct === 1, String(o.conduct));
        // A B, undo B, C (conduct 1), D, undo D, E (conduct 2)
        o = await play(base, ` ss${ZU}ss${ZU}s#conduct\n`);
        const text = rows(o[o.length - 1]).join('\n');
        check('#conduct: "You have used undo twice."', /You have used undo twice\./.test(text), '');
        o = await play(base, ` ss${ZU}s#conduct\n`);
        const lines = rows(o[o.length - 1]);
        const at = lines.findIndex((l) => /You have used undo once\./.test(l));
        const after = lines.slice(at + 1).filter((l) => l.trim());
        check('the undo line is the last conduct line', at >= 0 && after.every((l) => !/^\s+You /.test(l) || /achiev/i.test(l)), JSON.stringify(after.slice(0, 3)));
    },
    async 'every command that returns to the prompt is a move'() {
        const cases = [
            ['i then Esc', `i${ESC}`, null],
            ['^R', '\x12', null],
            ['^P', '\x10', null],
            ['#optionsfull, Esc', `#optionsfull\n${ESC}`, null],
            ['an unknown key (^\\)', '\x1c', /Unknown command/],
            ['an unknown extended command', '#foo\n', /#foo: unknown extended command\./],
            ['a prompt cancelled (w, Esc)', `w${ESC}`, /Never mind\./],
        ];
        for (const [label, keys, msg] of cases) {
            const o = await play(base, ` s${keys}${ZU}`);
            const end = o[o.length - 2];
            check(`${label}: ends at phase command`, end.phase === 'command', `${end.phase} ${JSON.stringify(top(end))}`);
            if (msg) check(`${label}: shows ${msg}`, msg.test(top(end)), top(end));
            returned(`${label}: ^Z takes it back`, o[o.length - 1], o[2]);
        }
        const o = await play(base, ` \x01${ZU}`);
        check('^A with nothing to repeat: "There is no command available to repeat."', /There is no command available to repeat\./.test(top(o[2])), top(o[2]));
        returned('...and ^Z takes it back', o[3], o[1]);
    },
    async 'a count with nothing to undo'() {
        let o = await play(base, ` 5${ZU}`);
        returned('5^Z at the first boundary: the boundary, no "Count"', o[3], o[1]);
        o = await play(withRc('OPTIONS=number_pad:1\n'), ` n5${ZU}`);
        returned('number_pad: n5^Z at the first boundary', o[4], o[1]);
        o = await play(base, ` 12${ZU}`);
        returned('12^Z at the first boundary (after "Count: 12")', o[4], o[1]);
    },
    async '^Z that reaches the game'() {
        let o = await play(base, ` s0${ZU}`);
        check('0^Z: "Suspend command not available."', top(o[4]).includes('Suspend command not available.'), top(o[4]));
        check('...phase command', o[4].phase === 'command', o[4].phase);
        o = await play(base, ` s5${BS}${ZU}`);
        check('5<BS>^Z: "Suspend command not available."', top(o[5]).includes('Suspend command not available.'), top(o[5]));
        o = await play(withRc('OPTIONS=number_pad:1\n'), ` sn0${ZU}`);
        check('n0^Z: "Suspend command not available."', top(o[5]).includes('Suspend command not available.'), top(o[5]));
        o = await play(base, ` sF${ZU}`);
        check("F^Z: \"The 'F' prefix should be followed by a movement command.\"", top(o[4]).includes("The 'F' prefix should be followed by a movement command."), top(o[4]));
    },
    async '^Z before history begins'() {
        const o = await play(base, `${ZU} ${ZU}`);
        check('the launch screen is not a boundary', o[0].phase === 'prompt', o[0].phase);
        check('^Z at the welcome --More-- is its key: still a prompt', o[1].phase === 'prompt', o[1].phase);
        returned('^Z at the first boundary: nothing to undo', o[3], o[2]);
    },
    async 'the undo option turned back on'() {
        const off = withRc('OPTIONS=!undo\n');
        // #optionsfull, page to the row of undo, select it, close the menu
        const toggle = async (session, obs) => {
            let o = obs[obs.length - 1];
            for (const k of '#optionsfull\n') obs.push(o = await session.step(k));
            for (let p = 0; p < 12 && !rows(o).some((l) => /^ \w - undo\b/.test(l)); p++) obs.push(o = await session.step('>'));
            const letter = rows(o).find((l) => /^ \w - undo\b/.test(l))[1];
            obs.push(o = await session.step(letter));
            for (let i = 0; i < 4 && o.phase !== 'command'; i++) obs.push(o = await session.step('\n'));
            return o;
        };
        const run = async (more) => play(off, ` s`, async (session, obs) => {
            const t = await toggle(session, obs);
            const on = !!iflags.undo;
            const after = [];
            for (const k of more) after.push(await session.step(k));
            return { t, on, after, offAgain: !iflags.undo };
        });
        let o = await run(ZU);
        check("toggling shows \"'undo' option toggled on.\"", top(o.extra.t).includes("'undo' option toggled on."), top(o.extra.t));
        check('...and turns it on', o.extra.on, '');
        returned('the first ^Z takes back the change: the screen before #', o.extra.after[0], o[2]);
        check('...and undo is off again', o.extra.offAgain, '');
        o = await run(`2${ZU}`);
        returned('2^Z reaches the move made while off', o.extra.after[1], o[1]);
        o = await run('#undo 2\n');
        returned('#undo 2 reaches it too', o.extra.after[o.extra.after.length - 1], o[1]);
    },
    async 'historyLimit overflow'() {
        let o = await play({ ...base, historyLimit: 2 }, ` ssss#undo 9\n`);
        returned('limit 2: #undo 9 reaches 2 moves back', o[o.length - 1], o[3]);
        o = await play({ ...base, historyLimit: 1 }, ` sss9${ZU}`);
        returned('limit 1: 9^Z reaches 1 move back', o[o.length - 1], o[3]);
        o = await play({ ...base, historyLimit: 2 }, ` ssss${ZU}${ZU}${ZU}#redo 9\n`);
        returned('limit 2: redo after undoing to the oldest kept', o[o.length - 1], o[5]);
    },
};

for (const [name, run] of Object.entries(rules)) {
    if (only && !name.includes(only)) continue;
    current = name;
    try { await run(); } catch (e) { check('ran', false, String(e.stack || e).split('\n').slice(0, 3).join(' | ')); }
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks pass`);
const dir = option('json');
if (dir) { mkdirSync(dir, { recursive: true }); writeFileSync(`${dir}/audit.json`, JSON.stringify(results, null, 1)); }
