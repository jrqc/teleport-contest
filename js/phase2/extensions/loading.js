// js/phase2/extensions/loading.js: loading the enabled modules into a new game (phase2/
// extensions/API.md, "Module identity and loading", "Loading").
//
// The C calls p2_modules_load() once character creation has ended (the choice of modules is
// final) and before the game is made (allmain.c newgame(), before the first level). Each
// enabled module, in config.jsModules order, is imported from its files; its declarations are
// checked; its content, definition and levels are registered; its install(api) runs; and its
// notices are registered. Then the types the modules declare are built (types.js). None of it draws a random number. A module that breaks a rule
// refuses the game, naming the module and the rule.
import { importTree, TreeRefused } from '../../crt/loader.js';
import { hasDataFile } from '../../nhprocess.js';
import { enabled } from '../mods.js';
import { moduleApi } from './api.js';
import { checkDeclarations } from './declarations.js';
import { resetDescriptions } from './descriptions.js';
import { resetListeners } from './events.js';
import { serveLevelFiles } from './levels.js';
import { loaded } from './loaded.js';
import { ModuleRefused } from './modules.js';
import { resetStates } from './persistence.js';
import { replaceSokoban } from './sokoban.js';
import { endReflections } from './map.js';
import { buildTypes, resetTypes } from './types.js';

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
