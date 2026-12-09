// js/phase2/livesnap/fields/modules.js: what a record keeps of the game's modules (phase2/state/
// FIELDS.md 4.1.1; extensions/API.md "Persistence"): the global part's modules extension (the
// enabled modules, each one's api.state, the types they add) and a level part's map-descriptions
// extension (the descriptions modules gave its squares).
//
// The import loads the record's modules as a restore loads a save's (c-patch 024, before
// anything else of the game): each module is installed again, then gets its saved api.state,
// and its types take the indexes after NetHack's own, so the ruleset keys `mod:...` name them
// (ruleset.js). The types must be the record's, in its order.
import { isDeepStrictEqual } from 'node:util';
import { modulesText, restoreModules } from '../../extensions/index.js';
import { levelDescriptions, restoreDescriptions } from '../../extensions/descriptions.js';
import { COLNO } from '../../../nh/global.h.js';
import { moduleArtifacts, moduleMonsters, moduleObjects } from '../../extensions/types.js';
import { enumeration } from '../ruleset.js';

export const MODULES = 'ai.mazesofmenace.phase2.modules.v1';
export const MAP_DESCRIPTIONS = 'ai.mazesofmenace.phase2.map-descriptions.v1';

// The host's own entry in each module's state (FIELDS.md: always true in a save)
const HOST_ENABLED = '__host_enabled';

/** The added types as the extension lists them, in registration (index) order. */
function addedTypes() {
    const madeLike = (kind) => ([, type]) => ({ key: `mod:${type.spec.id}`, like: enumeration(kind).keyOf(type.like) });
    return {
        objectTypes: [...moduleObjects].map(madeLike('object')),
        monsterTypes: [...moduleMonsters].map(madeLike('monster')),
        artifactTypes: [...moduleArtifacts].map(([, type]) => ({ key: `mod:${type.spec.id}` })),
    };
}

/** The global part's extensions: the modules one while a module is enabled, else none. */
export function modulesExtensions() {
    const modules = JSON.parse(modulesText());
    if (!modules.length) return {};
    return {
        [MODULES]: {
            modules: modules.map(({ id, version, namespace }) => ({ id, version, namespace: namespace ?? null })),
            moduleState: Object.fromEntries(modules.map(({ id, state }) => [id, { [HOST_ENABLED]: true, ...Object.fromEntries(state) }])),
            ...addedTypes(),
        },
    };
}

/**
 * Loads the modules of `extension` (none when it is absent) with their api.state, as the host's
 * restoreModules() does for a save, and checks that they add the record's types.
 */
export async function importModules(extension) {
    const modules = extension?.modules ?? [];
    await restoreModules(JSON.stringify(modules.map(({ id, version, namespace }) => ({
        id, version, namespace: namespace ?? undefined,
        state: Object.entries(extension.moduleState?.[id] ?? {}).filter(([key]) => key !== HOST_ENABLED),
    }))));
    const added = addedTypes();
    for (const [list, types] of Object.entries(added)) {
        if (!isDeepStrictEqual(extension?.[list] ?? [], types)) {
            throw new RangeError(`livesnap: the record's ${list} are not those its modules add (${types.map((t) => t.key)})`);
        }
    }
}

/** Level `ledger`'s part extensions: its squares' descriptions, row-major, when it has any. */
export function descriptionExtensions(ledger) {
    const squares = levelDescriptions.get(ledger);
    if (!squares?.size) return {};
    const descriptions = [...squares].sort(([a], [b]) => a - b).map(([square, { text, glyph, color }]) => ({
        position: [square % COLNO, Math.floor(square / COLNO)], text,
        ...(glyph === undefined ? {} : { glyph }), ...(color === undefined ? {} : { color }),
    }));
    return { [MAP_DESCRIPTIONS]: { descriptions } };
}

/** Level `ledger`'s descriptions from its part's extension (none when it is absent). */
export function importDescriptions(ledger, extension) {
    if (!extension) return;
    restoreDescriptions(ledger, extension.descriptions.map(({ position: [x, y], text, glyph, color }) => [x, y, { text, glyph, color }]));
}
