// js/phase2/livesnap/index.js: Livesnap export and import (phase2/README.md "Livesnap";
// phase2/state/FIELDS.md), the entry of js/phase2/livesnap/. The adapter (js/phase2/adapter.js)
// calls these two.
//
// Not implemented yet (milestone M3): both refuse with an error rather than give a wrong record
// or a wrong game.

/** session.exportLivesnap(): the record of a game standing at a command boundary. */
export async function exportLivesnap(_game) {
    throw new Error('exportLivesnap: not supported yet');
}

/** importLivesnap(record, config?, context?): a new session at the record's point. */
export async function importLivesnap(_record, _config, _context = {}) {
    throw new Error('importLivesnap: not supported yet');
}
