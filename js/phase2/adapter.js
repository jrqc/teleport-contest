// js/phase2/adapter.js: the Phase 2 adapter contract (phase2/README.md), re-exported by
// phase2-adapter.mjs at the repository root.
//
// createSession boots a new game; a session steps it one key at a time (js/phase2/game.js),
// with undo and redo (js/phase2/history.js). Not yet here: exportLivesnap and importLivesnap
// (Livesnap) and extension modules. They refuse with an error rather than return a wrong state.
import { InMemoryStorage } from '../storage.js';
import { Game } from './game.js';

class Session {
    constructor(game) { this.game = game; }
    step(key) { return this.game.step(key); }
    async exportLivesnap() { throw new Error('exportLivesnap: not supported yet'); }
    async close() { this.game.close(); }
}

export async function createSession(config, context = {}) {
    if (config.jsModules?.length) throw new Error('createSession: extension modules are not supported yet');
    // no storage given: a fresh one, never the host's global localStorage
    const game = new Game(config, context.storage ?? new InMemoryStorage());
    return { session: new Session(game), observation: await game.observe() };
}

export async function importLivesnap(_record, _config, _context = {}) {
    throw new Error('importLivesnap: not supported yet');
}
