// js/phase2/game.js: one run of the engine, driven one key at a time.
//
// The engine (js/nhprocess.js) is the recorder's NetHack process, transpiled. It runs as a
// coroutine: when it reads a key and none is queued it calls readKey and waits. A Game
// gives it one key per step() and lets it run until it waits again or ends; what it
// produced on the way is the step's observation (phase2/README.md "observation"):
//   screen           the tty port's capture at the key wait (an 'input' marker), as recorded;
//   animationFrames  the captures at each delay_output() before it ('anim' markers);
//   rng              the core PRNG calls logged since the last observation;
//   phase            'command' when the wait is parse()'s first read (p2_boundary, cmd.c),
//                    'prompt' for any other wait, 'terminal' once the process has ended;
//   turn             the turn counter, svm.moves.
//
// Every key goes to the undo history first (history.js), which may answer it itself (undo)
// and which records each command boundary.
//
// The engine keeps its state in module variables, so a process holds one live Game: a new
// one ends the old (close), and every boot resets all modules.
import { bootProcess, encodeScreen } from '../nhprocess.js';
import { svm } from '../nh/decl.js';
import { host, resetHost } from './bridge.js';
import { buildLevel } from './extensions/levels.js';
import { descriptionAt, describeSquare } from './extensions/descriptions.js';
import * as hooks from './extensions/hooks.js';
import { reflectionSource, reflectionTarget } from './extensions/map.js';
import { floatingSupport } from './extensions/water.js';
import { drawnMonster, drawnObject, monsterCount, objectCount } from './extensions/types.js';
import { loadModules, resetExtensions } from './extensions/loading.js';
import { History } from './history.js';
import { resetMods } from './mods.js';
import { decodeScreen } from './screen.js';

let live = null;

export class Game {
    /** Boot the engine for `config` (phase2/README.md "Launch config") with the listed modules; then await observe(). */
    constructor(config, modules, storage) {
        if (live) live.close();
        live = this;
        this.rng = [];
        this.frames = [];
        this.screen = null;
        this.atCommand = false;      // p2_boundary since the last key
        this.ended = false;
        this.error = null;
        this.giveKey = null;         // resolves the engine's pending readKey
        this.wake = null;            // resolves observe() when the engine waits or ends
        this.atBoundary = false;     // the last observation was at a command boundary
        const history = this.history = new History(config.historyLimit ?? 100, { check: !!config.$undoCheck });
        host.boundary = () => { this.atCommand = true; };
        host.extcmd = (n) => history.extcmd(n);
        host.extcmdCancel = () => history.extcmdCancel();
        host.undoCmd = (dir) => history.undoCmd(dir);
        host.modulesLoad = loadModules;
        host.levelBuild = buildLevel;
        host.describeSquare = describeSquare;
        host.descriptionAt = descriptionAt;
        Object.assign(host, { drawnMonster, drawnObject, monsterCount, objectCount, hooks, reflectionSource, reflectionTarget,
            floatingSupport });
        resetMods(modules);
        resetExtensions();
        this.run = bootProcess({
            seed: config.seed, datetime: config.datetime, tzOffset: config.tzOffset, nethackrc: config.nethackrc,
            configfile_path: config.configfile_path, unix_username: config.unix_username, storage,
            onMarker: (m) => {
                // as recorded: the judge's Base screens are scripts/record-session.mjs recordings,
                // which write a blank run of 5 or more as a cursor move (painting nothing, so an
                // inverse run of spaces reads back plain) and drop trailing blanks
                const s = decodeScreen(encodeScreen(m.payload), m.cx, m.cy);
                if (m.kind === 'anim') this.frames.push(s);
                else if (m.kind === 'input') this.screen = s;
            },
            onRng: config.$rngTags ? (call, full) => this.rng.push(full) : (call) => this.rng.push(call),   // $rngTags: tools only
            readKey: () => new Promise((resolve) => { this.giveKey = resolve; this.settle(); }),
        });
        this.run.done.then((r) => {
            this.ended = true;
            this.error = r.error ?? null;
            this.run.flush();
            this.settle();
        });
        this.settled = new Promise((resolve) => { this.wake = resolve; });
    }

    settle() { const w = this.wake; this.wake = null; if (w) w(); }

    /** The observation once the engine waits for a key or has ended; a boundary goes to the history. */
    async observe(record = true) {
        await this.settled;
        if (this.error) throw this.error;
        let obs = {
            phase: this.ended ? 'terminal' : this.atCommand ? 'command' : 'prompt',
            turn: Number(svm.moves),
            screen: this.screen ?? decodeScreen('', 0, 0),
            rng: this.rng,
            animationFrames: this.frames,
        };
        this.rng = [];
        this.frames = [];
        if (obs.phase === 'command' && record) obs = await this.history.boundary(obs);
        this.atBoundary = obs.phase === 'command';
        this.dropHistoryLog();
        return obs;
    }

    /** One key (a one-character string, 8-bit) in; the observation after it. */
    async step(key) {
        if (this.ended) return this.observe();
        const r = this.history.route(key, this.atBoundary);
        if (r.undo) {
            // a count typed at the boundary is still being read: Esc ends it, back at the boundary
            // (with altmeta, Esc waits for a key to make Meta+key, and Esc Esc reads as Esc)
            for (let i = 0; r.counting && !this.atCommand && i < 2; i++) await this.feed('\x1b', false);
            if (r.counting && !this.atCommand) throw new Error('undo: Esc did not end the count');
            const obs = await this.history.go(-r.undo, r.counting);
            this.atBoundary = true;
            this.dropHistoryLog();
            return obs;
        }
        return this.feed(key, true);
    }

    // The history's own saving and restoring is no key's: the PRNG calls it logs (the
    // restore's role_init() draws the quest leader's gender, and the PRNG state is put back
    // after) and any frames are dropped.
    dropHistoryLog() { this.rng = []; this.frames = []; }

    async feed(key, record) {
        this.settled = new Promise((resolve) => { this.wake = resolve; });
        this.atCommand = false;
        const give = this.giveKey;
        this.giveKey = null;
        give(key === '\r' ? 10 : key.charCodeAt(0) & 0xff);   // the recorder's tty maps CR to LF
        return this.observe(record);
    }

    /** End the run: the engine stays suspended at its key wait and is dropped. */
    close() {
        if (live === this) { live = null; resetHost(); resetExtensions(); }
        this.ended = true;
        this.giveKey = null;
    }
}
