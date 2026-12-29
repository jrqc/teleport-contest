// js/adapter/livesnap/index.js: Livesnap export and import (phase2/README.md "Livesnap";
// phase2/state/FIELDS.md), the entry of js/adapter/livesnap/. The adapter (js/adapter/adapter.js)
// calls these.
//
// An imported game boots as a new process would, with the record's launch config; where main()
// would look for a save file it asks the Game's importer (c-patch 025), which fills the engine
// from the record (import.js). Its history starts empty: it cannot be undone past its load
// (phase2/UNDO.md).
//
// An export reads the engine (export.js), the other levels from their level files, and leaves
// the game as it was. What it cannot write yet it refuses with a RangeError rather than give a
// wrong record (the judge counts that export as failed, and the session goes on).
import { jsonEqual } from './equal.js';
import { exportRecord } from './export.js';
import { importGame } from './import.js';
import { freshStream } from './state.js';
import { iflags } from '../../nh/decl.js';
import { CONFIGFILE } from '../../nhprocess.js';

/** session.exportLivesnap(): the record of a game standing at a command boundary. */
export async function exportLivesnap(game) {
    if (game.ended || !game.atCommand) throw new Error('exportLivesnap: the game is not at a command boundary');
    // a game started here gets its id (FIELDS.md 4.2: kept by every copy, and not compared)
    game.livesnap ??= { gameId: `game:${game.config.seed}.${game.config.datetime}`, seed: game.config.seed, luaStream: freshStream(game.config.seed) };
    return exportRecord(game);
}

// the launch settings a record keeps (phase2/README.md: historyLimit is the host's, never kept),
// each with its value when a config leaves it out: a setting given as its default is the same setting
const SETTINGS = { seed: undefined, datetime: undefined, tzOffset: 0, nethackrc: undefined, unix_username: undefined, configfile_path: CONFIGFILE };

/**
 * The launch config of an import of `record` under `config` (phase2/README.md, importLivesnap):
 * refused unless the record's modules are configured in `config`, in the same order, with the
 * same identities and bytes, and its other settings are the same. Modules the record leaves out
 * stay installed (and disabled, as the record's `mods` option has them).
 */
export function importConfig(record, config) {
    if (record?.format !== 'mazes-phase2-session-3' || record.game?.schemaVersion !== 1) throw new Error('importLivesnap: not a mazes-phase2-session-3 record');
    if (!config) return { ...record.config };
    for (const [name, fallback] of Object.entries(SETTINGS)) {
        if (!jsonEqual(record.config[name] ?? fallback, config[name] ?? fallback)) throw new Error(`importLivesnap: the record's ${name} is not the config's`);
    }
    const configured = config.jsModules ?? [];
    let next = 0;
    for (const module of record.config.jsModules ?? []) {
        while (next < configured.length && configured[next].id !== module.id) next++;
        if (next === configured.length) throw new Error(`importLivesnap: module '${module.id}' is not configured (or not in the record's order)`);
        const { id, entry, files } = configured[next++];
        if (!jsonEqual({ id, entry, files }, { id: module.id, entry: module.entry, files: module.files })) throw new Error(`importLivesnap: module '${module.id}' differs from the configured one`);
    }
    return { ...record.config, jsModules: config.jsModules, historyLimit: config.historyLimit };
}

/**
 * The importer a Game calls in place of a save file's restore: the game of `record`. Its player
 * name is main()'s before that (c-patch 029), which would otherwise ask for one.
 */
export function importerOf(record) {
    const importer = async (game) => {
        game.livesnap = { gameId: record.game.manifest.gameId, seed: record.config.seed, luaStream: freshStream(record.config.seed) };
        await importGame(record, game.livesnap);
        iflags.undo = record.settings.historyEnabled ? 1 : 0;   // the undo option (UNDO.md)
    };
    importer.playerName = record.game.parts.global.player.name;
    return importer;
}
