// js/adapter/extensions/index.js: the extension host (phase2/extensions/API.md), the entry of
// js/adapter/extensions/. A session (js/adapter/game.js) starts it with the configured modules
// and installs its handlers of the C side (extensionHost) in bridge.js's `host`.
//
// Loading (API.md, "Module identity and loading", "Loading"): the C calls p2_modules_load()
// once character creation has ended (the choice of modules is final) and before the game is
// made (allmain.c newgame(), before the first level). Each enabled module, in config.jsModules
// order, is imported from its files; its declarations are checked; its content, definition and
// levels are registered; its install(api) runs; and its notices are registered. Then the types
// the modules declare are built (types.js). None of it draws a random number. A module that
// breaks a rule refuses the game, naming the module and the rule.
import { importTree, TreeRefused } from '../../crt/loader.js';
import { hasDataFile } from '../../nhprocess.js';
import { moduleApi } from './api.js';
import { checkDeclarations } from './declarations.js';
import { descriptionAt, describeSquare, resetDescriptions } from './descriptions.js';
import { resetListeners } from './events.js';
import * as hooks from './hooks.js';
import { buildLevel, serveLevelFiles } from './levels.js';
import { loaded } from './loaded.js';
import { endReflections, reflectionSource, reflectionTarget } from './map.js';
import { ModuleRefused } from './modules.js';
import { enableSaved, enabled, resetMods } from './mods.js';
import { resetStates, restoreState, savedState } from './persistence.js';
import { replaceSokoban } from './sokoban.js';
import { buildTypes, monsterCount, monsterLike, objectCount, objectLike, objectSpec, resetTypes } from './types.js';
import { transferLanding } from './movement.js';
import { floatingSupport } from './water.js';

export { listModules } from './modules.js';

/** The host's handlers of the C side (bridge.js `host`): loading, levels, map squares, types, hooks. */
export const extensionHost = {
    loadModules, buildLevel, describeSquare, descriptionAt, reflectionSource, reflectionTarget, floatingSupport,
    monsterLike, objectLike, objectSpec, monsterCount, objectCount, hooks, transferLanding, modulesText, restoreModules,
};

/** A new session: `modules` (listModules) are configured, none loaded yet. */
export function startExtensions(modules) {
    resetMods(modules);
    resetExtensions();
}

/** A new game: nothing loaded, no listeners, no module state or types, no described square. */
export function resetExtensions() {
    loaded.length = 0;
    resetListeners();
    resetStates();
    resetDescriptions();
    resetTypes();
    endReflections();
}

/** NetHack has a special level of that name (its <name>.lua), which no module level may shadow. */
const isNativeLevel = (name) => hasDataFile(`${name}.lua`);

/** C newgame(): import, check and install every enabled module. */
export async function loadModules() {
    for (const listing of enabled()) {
        let exports;
        try {
            exports = await importTree(listing.files, listing.entry);
        } catch (error) {
            const rule = error instanceof TreeRefused ? error.message : `its code does not load: ${error.message}`;
            throw new ModuleRefused(`'${listing.id}'`, rule);
        }
        checkDeclarations(listing, exports, isNativeLevel);
        const api = moduleApi(listing);
        loaded.push({ listing, exports, api });
        if (exports.definition) {
            replaceSokoban(exports.definition);
            serveLevelFiles(exports.definition);
        }
        exports.install(api);
    }
    buildTypes(loaded);
}

/** C (dosave0, c-patch 024): what a save keeps of the game's modules: each one's identity and api.state. */
export function modulesText() {
    return JSON.stringify(loaded.map(({ listing, exports }) => ({
        id: listing.id, version: listing.version, namespace: exports.content.namespace, state: savedState(listing.id),
    })));
}

/**
 * C (dorecover, c-patch 024): the save's modules are loaded as a new game loads the enabled
 * ones, then each gets its saved api.state. A module whose version or namespace is not the
 * save's, or whose saved state has another schema_version, is refused (a TypeError).
 */
export async function restoreModules(text) {
    const saved = JSON.parse(text);
    enableSaved(saved.map(({ id }) => id));
    await loadModules();
    for (const { id, version, namespace, state } of saved) {
        const { listing, exports } = loaded.find((module) => module.listing.id === id);
        if (listing.version !== version || exports.content.namespace !== namespace) {
            throw new TypeError(`restore: '${id}' was saved as version ${version}, namespace '${namespace}'; `
                + `it is version ${listing.version}, namespace '${exports.content.namespace}'`);
        }
        const schema = state.find(([key]) => key === 'schema_version')?.[1];
        if (schema !== undefined && schema !== listing.version) {
            throw new TypeError(`restore: '${id}' state has schema_version ${schema}; the module is version ${listing.version}`);
        }
        restoreState(id, state);
    }
}
