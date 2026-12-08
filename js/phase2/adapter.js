// js/phase2/adapter.js: the Phase 2 adapter contract (phase2/README.md), re-exported by
// phase2-adapter.mjs at the repository root.
//
// createSession boots a new game; a session steps it one key at a time (js/phase2/game.js),
// with undo and redo (js/phase2/undo/). The configured extension modules are listed first
// (js/phase2/extensions/): a module that breaks a rule refuses the launch; the game loads the
// enabled ones. exportLivesnap and importLivesnap are js/phase2/livesnap/'s.
import { InMemoryStorage } from '../storage.js';
import { listModules } from './extensions/index.js';
import { Game } from './game.js';
import { exportLivesnap, importConfig, importerOf } from './livesnap/index.js';

class Session {
    constructor(game) { this.game = game; }
    step(key) { return this.game.step(key); }
    async exportLivesnap() { return exportLivesnap(this.game); }
    async close() { this.game.close(); }
}

export async function createSession(config, context = {}) {
    const modules = listModules(config.jsModules);
    // no storage given: a fresh one, never the host's global localStorage
    const game = new Game(config, modules, context.storage ?? new InMemoryStorage());
    return { session: new Session(game), observation: await game.observe() };
}

/** A session resumed from Livesnap record `record` (js/phase2/livesnap/). */
export async function importLivesnap(record, config, context = {}) {
    const launch = importConfig(record, config);
    const modules = listModules(launch.jsModules);
    const game = new Game(launch, modules, context.storage ?? new InMemoryStorage(), importerOf(record));
    return { session: new Session(game), observation: await game.observe() };
}
