// js/adapter/game.js: one run of the engine, driven one key at a time.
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
// Every key goes to the undo history first (js/adapter/undo/), which may answer it itself
// (undo) and which records each command boundary. The extension host (js/adapter/extensions/)
// answers the C side's calls for the modules.
//
// The engine keeps its state in module variables, so a process holds one live Game: a new
// one ends the old (close), and every boot resets all modules.
import { bootProcess, encodeScreen } from '../nhprocess.js';
import { svm } from '../nh/decl.js';
import { host, resetHost } from './bridge.js';
import { extensionHost, resetExtensions, startExtensions } from './extensions/index.js';
import { resetLineMoves } from './livesnap/messagemoves.js';
import { resetLevelMoves } from './livesnap/levelmoves.js';
import { decodeScreen } from './screen.js';
import { History } from './undo/index.js';

const ESCAPE = '\x1b', RETURN = '\r', LINE_FEED = 10;

let live = null;

export class Game {
    /**
     * Boot the engine for `config` (phase2/README.md "Launch config") with the listed modules;
     * then await observe(). With `importer`, the game is not a new one: main() has it fill the
     * engine (js/adapter/livesnap/: importLivesnap) where it would restore a save file.
     */
    constructor(config, modules, storage, importer = null) {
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
        this.config = config;
        this.livesnap = null;        // what a Livesnap record keeps beside the engine (js/adapter/livesnap/state.js)
        this.resuming = false;       // an import's first moveloop pass is still to come (p2_import_resumed)
        const history = this.history = new History(config.historyLimit ?? 100, { check: !!config.$undoCheck });
        Object.assign(host, extensionHost, {
            boundary: () => { this.atCommand = true; },
            extendedCommand: (count) => history.extendedCommand(count),
            extendedCommandCancelled: () => history.extendedCommandCancelled(),
            undoCommand: (direction) => history.undoCommand(direction),
            // an import's PRNG calls and frames are no key's (importLivesnap returns rng: [])
            importGame: async () => { if (!importer) return false; await importer(this); this.dropHistoryLog(); this.resuming = true; return true; },
            imported: () => importer !== null,
            importName: () => importer?.playerName ?? null,
            importResumed: () => { const first = this.resuming; this.resuming = false; return first; },
        });
        startExtensions(modules);
        this.run = bootProcess({
            seed: config.seed, datetime: config.datetime, tzOffset: config.tzOffset, nethackrc: config.nethackrc,
            configfile_path: config.configfile_path, unix_username: config.unix_username, storage,
            onMarker: (marker) => {
                // as recorded: the judge's Base screens are scripts/record-session.mjs recordings,
                // which write a blank run of 5 or more as a cursor move (painting nothing, so an
                // inverse run of spaces reads back plain) and drop trailing blanks
                const screen = decodeScreen(encodeScreen(marker.payload), marker.cx, marker.cy);
                if (marker.kind === 'anim') this.frames.push(screen);
                else if (marker.kind === 'input') this.screen = screen;
            },
            onRng: config.$rngTags ? (call, full) => this.rng.push(full) : (call) => this.rng.push(call),   // $rngTags: tools only
            readKey: () => new Promise((resolve) => { this.giveKey = resolve; this.settle(); }),
        });
        this.run.done.then((result) => {
            this.ended = true;
            this.error = result.error ?? null;
            this.run.flush();
            this.settle();
        });
        this.settled = new Promise((resolve) => { this.wake = resolve; });
    }

    /** The engine waits for a key or has ended: observe() may go on. */
    settle() {
        const wake = this.wake;
        this.wake = null;
        if (wake) wake();
    }

    /** The observation once the engine waits for a key or has ended; a boundary goes to the history. */
    async observe(record = true) {
        await this.settled;
        if (this.error) throw this.error;
        let observation = {
            phase: this.ended ? 'terminal' : this.atCommand ? 'command' : 'prompt',
            turn: Number(svm.moves),
            screen: this.screen ?? decodeScreen('', 0, 0),
            rng: this.rng,
            animationFrames: this.frames,
        };
        this.rng = [];
        this.frames = [];
        if (observation.phase === 'command' && record) observation = this.history.boundary(observation);
        this.screen = observation.screen;   // after #undo or #redo, the history point's (what a Livesnap export reads)
        this.atBoundary = observation.phase === 'command';
        this.dropHistoryLog();
        return observation;
    }

    /** One key (a one-character string, 8-bit) in; the observation after it. */
    async step(key) {
        if (this.ended) return this.observe();
        const route = this.history.route(key, this.atBoundary);
        if (route.undo) {
            // a count typed at the boundary is still being read: Esc ends it, back at the boundary
            // (with altmeta, Esc waits for a key to make Meta+key, and Esc Esc reads as Esc)
            for (let tries = 0; route.counting && !this.atCommand && tries < 2; tries++) await this.feed(ESCAPE, false);
            if (route.counting && !this.atCommand) throw new Error('undo: Esc did not end the count');
            const observation = this.history.go(-route.undo, route.counting);
            this.screen = observation.screen;   // the history point's
            this.atBoundary = true;
            this.dropHistoryLog();
            return observation;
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
        give(key === RETURN ? LINE_FEED : key.charCodeAt(0) & 0xff);   // the recorder's tty maps CR to LF
        return this.observe(record);
    }

    /** End the run: the engine stays suspended at its key wait and is dropped. */
    close() {
        if (live === this) { live = null; resetHost(); resetExtensions(); resetLineMoves(); resetLevelMoves(); }
        this.ended = true;
        this.giveKey = null;
    }
}
