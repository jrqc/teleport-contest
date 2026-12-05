// js/phase2/undo/index.js: undo and redo (phase2/UNDO.md; method/phase2-design.md a), the
// entry of js/phase2/undo/. The session (js/phase2/game.js) owns one History.
//
// History points are the command boundaries. A point holds the engine's state (state.js) and
// the observation shown there. `current` is the point the game stands at (or last passed); the
// points after it, up to `newest`, are the undone moves waiting to be redone.
//
// The history sees every key before the game (route), so that:
//   - at a boundary, the undo key (^Z, or ^Y with number_pad:-1) undoes one move, or as many
//     as a count typed first (87^Z; n87^Z with number_pad), without reaching the game;
//   - #undo N and #redo N run once their command has ended, at the next boundary
//     (the C hooks p2_extcmd and p2_undo_cmd);
//   - an extended-command prompt cancelled empty (or the extmenu menu cancelled) is no move:
//     with moves waiting it goes back to the point before '#'; otherwise its screen becomes
//     the current point's;
//   - the first key of a move that drops waiting moves raises the undo conduct
//     (u.uconduct.reserved1) by one before the game sees it.
import { iflags, u } from '../../nh/decl.js';
import { EngineState } from './state.js';

const CONTROL_Y = '\x19', CONTROL_Z = '\x1a';
/** iflags.num_pad_mode with number_pad off: 1 is number_pad:-1, y and z swapped (QWERTZ keyboards). */
const SWAP_Y_AND_Z = 1;

/** A screen of the history, as a new observation's own (structuredClone took milliseconds). */
const copyScreen = (screen) => ({
    cells: screen.cells.map((row) => row.map((cell) => ({ ch: cell.ch, color: cell.color, attr: cell.attr }))),
    cursor: { ...screen.cursor },
});
const isDigit = (key) => key >= '0' && key <= '9';

/** What route() does with a key: give it to the game, or undo instead. */
const FEED = Object.freeze({ feed: true });
const undoMoves = (moves, counting) => ({ undo: moves, counting });

export class History {
    /** limit: config.historyLimit, the moves kept behind the current point (1..250); check: see state.js. */
    constructor(limit, { check = false } = {}) {
        this.limit = limit;
        this.engine = new EngineState({ check });
        this.points = [];
        this.current = -1;
        this.newest = -1;
        this.count = null;          // a count typed at the boundary: its digits (after 'n' with number_pad)
        this.commandLine = null;    // after '#' at a boundary: what the line turned out to be
        this.request = null;        // #undo or #redo, to run at the next boundary
    }

    /** The undo key for the current options, or null while the undo option is off. */
    undoKey() {
        if (!iflags.undo) return null;
        return !iflags.num_pad && iflags.num_pad_mode === SWAP_Y_AND_Z ? CONTROL_Y : CONTROL_Z;
    }

    /** A new move starts: moves waiting to be redone are dropped, and the undo conduct rises. */
    startMove() {
        if (this.newest > this.current) {
            this.newest = this.current;
            this.points.length = this.current + 1;
            u.uconduct.reserved1 += 1;
        }
    }

    // ---- C hooks (bridge.js) ----
    /** The # line: count >= 1 for #undo or #redo with that count, -1 for #?, 0 for any other command. */
    extendedCommand(count) {
        this.commandLine = count === 0 ? 'move' : count < 0 ? null : { count };
        if (count === 0) this.startMove();
    }
    extendedCommandCancelled() { this.commandLine = 'cancelled'; }
    /** #undo (direction -1) or #redo (+1); while the undo option is off a bare one changes nothing. */
    undoCommand(direction) {
        const moves = !iflags.undo ? 0 : this.commandLine?.count ?? 1;
        this.request = { direction, moves };
    }

    /**
     * Before `key` reaches the game, standing at a boundary (atBoundary) or in a count typed
     * there: FEED to give the key to the game, or undoMoves(n) to undo n moves instead (the
     * game has a count to end first if `counting`).
     */
    route(key, atBoundary) {
        const undo = this.undoKey();
        if (this.count !== null) {
            const count = this.count;
            if (isDigit(key)) { this.count += key; return FEED; }
            this.count = null;
            if (undo !== null && key === undo && !(count.length && /^0+$/.test(count))) return undoMoves(count.length ? Number(count) : 1, true);
            if (key === '#') { this.commandLine = null; return FEED; }
            this.startMove();
            return FEED;
        }
        if (!atBoundary) return FEED;
        if (undo !== null && key === undo) return undoMoves(1, false);
        if (!iflags.num_pad && isDigit(key)) { this.count = key; return FEED; }
        if (iflags.num_pad && key === 'n') { this.count = ''; return FEED; }
        if (key === '#') { this.commandLine = null; return FEED; }
        this.startMove();
        return FEED;
    }

    // ---- points ----
    capture(observation) {
        return { state: this.engine.capture(), observation: { screen: observation.screen, turn: observation.turn } };
    }
    restore(index) {
        this.engine.restore(this.points[index].state);
        this.current = index;
    }

    /**
     * At a command boundary, after `observation`: record it, or run what the move was (#undo,
     * #redo, a cancelled prompt). The observation to report.
     */
    boundary(observation) {
        const commandLine = this.commandLine, request = this.request;
        this.commandLine = null; this.request = null; this.count = null;
        if (request) return this.go(request.direction * request.moves, true);
        if (commandLine === 'cancelled' && this.current >= 0) {
            if (this.newest > this.current) return this.go(0, true);
            this.points[this.current] = this.capture(observation);   // the keys join the move before
            return observation;
        }
        this.points.length = this.current + 1;
        this.points.push(this.capture(observation));
        if (this.points.length > this.limit + 1) this.points.shift();
        this.current = this.newest = this.points.length - 1;
        return observation;
    }

    /** Move `moves` points (negative: back) as far as history goes, restoring if moved or `always`; the observation there. */
    go(moves, always) {
        const index = Math.max(0, Math.min(this.newest, this.current + moves));
        if (index !== this.current || always) this.restore(index);
        const { screen, turn } = this.points[index].observation;
        return { phase: 'command', turn, screen: copyScreen(screen), rng: [], animationFrames: [] };
    }
}
