// js/phase2/history.js: undo and redo (phase2/UNDO.md; method/phase2-design.md a).
//
// History points are the command boundaries. A point holds the engine's state (state.js) and
// the observation shown there. `cur` is the point the game stands at (or last passed); the points
// after it, up to `top`, are the undone moves waiting to be redone.
//
// The history sees every key before the game (step), so that:
//   - at a boundary, the undo key (^Z, or ^Y with number_pad:-1) undoes one move, or as many
//     as a count typed first (87^Z; n87^Z with number_pad), without reaching the game;
//   - #undo N and #redo N run once their command has ended, at the next boundary
//     (the C hooks p2_extcmd and p2_undo_cmd);
//   - an extended-command prompt cancelled empty (or the extmenu menu cancelled) is no move:
//     with moves waiting it goes back to the point before '#'; otherwise its screen becomes
//     the current point's;
//   - the first key of a move that drops waiting moves raises the undo conduct
//     (u.uconduct.reserved1) by one before the game sees it.
import { iflags, u } from '../nh/decl.js';
import { EngineState } from './state.js';

const ESC = '\x1b';
/** A screen of the history, as a new observation's own (structuredClone took milliseconds). */
const copyScreen = (s) => ({ cells: s.cells.map((r) => r.map((c) => ({ ch: c.ch, color: c.color, attr: c.attr }))), cursor: { ...s.cursor } });
const isDigit = (k) => k >= '0' && k <= '9';

export class History {
    /** limit: config.historyLimit, the moves kept behind the current point (1..250); check: see state.js. */
    constructor(limit, { check = false } = {}) {
        this.limit = limit;
        this.engine = new EngineState({ check });
        this.points = [];
        this.cur = -1;
        this.top = -1;
        this.count = null;      // a count typed at the boundary: its digits (after 'n' with number_pad)
        this.ext = null;        // after '#' at a boundary: what the line turned out to be
        this.request = null;    // #undo or #redo, to run at the next boundary
    }

    /** The undo key for the current options, or null while the undo option is off. */
    undoKey() {
        if (!iflags.undo) return null;
        return !iflags.num_pad && iflags.num_pad_mode === 1 ? '\x19' : '\x1a';
    }

    /** A new move starts: moves waiting to be redone are dropped, and the undo conduct rises. */
    startMove() {
        if (this.top > this.cur) {
            this.top = this.cur;
            this.points.length = this.cur + 1;
            u.uconduct.reserved1 += typeof u.uconduct.reserved1 === 'bigint' ? 1n : 1;
        }
    }

    // ---- C hooks (bridge.js) ----
    /** The # line: n >= 1 for #undo/#redo with count n, -1 for #?, 0 for any other command. */
    extcmd(n) {
        this.ext = n === 0 ? 'move' : n < 0 ? null : n;
        if (n === 0) this.startMove();
    }
    extcmdCancel() { this.ext = 'cancel'; }
    /** #undo (dir -1) or #redo (+1); while the undo option is off a bare one changes nothing. */
    undoCmd(dir) { this.request = { dir, n: !iflags.undo ? 0 : typeof this.ext === 'number' ? this.ext : 1 }; }

    /**
     * Before key k reaches the game, standing at a boundary (atBoundary) or in a count typed
     * there: { undo: n } to undo n moves instead (the game has a count to end first if
     * `counting`), or { feed: true } to give the key to the game.
     */
    route(k, atBoundary) {
        const undo = this.undoKey();
        if (this.count !== null) {
            const c = this.count;
            if (isDigit(k)) { this.count += k; return { feed: true }; }
            this.count = null;
            if (undo !== null && k === undo && !(c.length && /^0+$/.test(c))) return { undo: c.length ? Number(c) : 1, counting: true };
            if (k === '#') { this.ext = null; return { feed: true }; }
            this.startMove();
            return { feed: true };
        }
        if (!atBoundary) return { feed: true };
        if (undo !== null && k === undo) return { undo: 1, counting: false };
        if (!iflags.num_pad && isDigit(k)) { this.count = k; return { feed: true }; }
        if (iflags.num_pad && k === 'n') { this.count = ''; return { feed: true }; }
        if (k === '#') { this.ext = null; return { feed: true }; }
        this.startMove();
        return { feed: true };
    }

    // ---- points ----
    capture(obs) {
        return { state: this.engine.capture(), obs: { screen: obs.screen, turn: obs.turn } };
    }
    restore(i) {
        this.engine.restore(this.points[i].state);
        this.cur = i;
    }

    /**
     * At a command boundary, after observation obs: record it, or run what the move was
     * (#undo, #redo, a cancelled prompt). The observation to report.
     */
    async boundary(obs) {
        const ext = this.ext, req = this.request;
        this.ext = null; this.request = null; this.count = null;
        if (req) return this.go(req.dir * req.n, true);
        if (ext === 'cancel' && this.cur >= 0) {
            if (this.top > this.cur) return this.go(0, true);
            this.points[this.cur] = this.capture(obs);   // the keys join the move before
            return obs;
        }
        this.points.length = this.cur + 1;
        this.points.push(this.capture(obs));
        if (this.points.length > this.limit + 1) this.points.shift();
        this.cur = this.top = this.points.length - 1;
        return obs;
    }

    /** Move n points (negative: back) as far as history goes; the observation there. */
    async go(n, touched) {
        const i = Math.max(0, Math.min(this.top, this.cur + n));
        if (i !== this.cur || touched) this.restore(i);
        const { screen, turn } = this.points[i].obs;
        return { phase: 'command', turn, screen: copyScreen(screen), rng: [], animationFrames: [] };
    }
}
