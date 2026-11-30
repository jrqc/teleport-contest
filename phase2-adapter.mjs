// phase2-adapter.mjs: the Phase 2 adapter contract (phase2/README.md,
// phase2/UNDO.md, phase2/extensions/API.md, phase2/state/FIELDS.md).
//
// STUB (Stage 0). It has the contract's shape and nothing more: every
// observation is a blank 24x80 screen at phase 'command', turn 0, with no RNG
// calls and no animation frames. It exists so that `node phase2/run-example.mjs`
// loads an adapter under the judge's sandbox (Node --permission, reads limited to
// package.json phase2.sources). The real adapter will drive the transpiled build
// (js/nhprocess.js bootProcess with readKey) one key at a time.

const ROWS = 24, COLS = 80;

function blankScreen() {
    const cells = [];
    for (let r = 0; r < ROWS; r++) {
        const row = [];
        for (let c = 0; c < COLS; c++) row.push({ ch: ' ', color: 'default', attr: 0 });
        cells.push(row);
    }
    return { cells, cursor: { row: 0, col: 0, visible: true } };
}

function observation() {
    return { phase: 'command', turn: 0, screen: blankScreen(), rng: [], animationFrames: [] };
}

class StubSession {
    constructor(config) { this.config = config; this.closed = false; }
    async step(_key) { return observation(); }
    async exportLivesnap() { throw new Error('phase2-adapter: exportLivesnap is not implemented (stub)'); }
    async close() { this.closed = true; }
}

export async function createSession(config, _context = {}) {
    return { session: new StubSession(config), observation: observation() };
}

export async function importLivesnap(record, config = record?.config, _context = {}) {
    return { session: new StubSession(config), observation: observation() };
}
