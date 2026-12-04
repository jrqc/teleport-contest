// js/phase2/extensions/water.js: the dry floating support a module level's floatState names
// (phase2/extensions/API.md, "level.floatState"): while the module's state value of that key
// is an integer map square [x, y] on the hero's level, NetHack treats that square of water as
// dry support. It is read from the module's state, so it saves and undoes with it.
import { is_pool } from '../../nh/dbridge.js';
import { COLNO, ROWNO } from '../../nh/global.h.js';
import { heroLevelId } from './levels.js';
import { loaded } from './loaded.js';
import { moduleStates } from './persistence.js';

/** Whether <x, y> is the floating support of the hero's level. */
export function floatingAt(x, y) {
    const id = heroLevelId();
    if (id === null) return false;
    for (const { listing, exports } of loaded) {
        const level = exports.definition?.levels.find((candidate) => candidate.id === id);
        if (!level?.floatState) continue;
        const support = moduleStates.get(listing.id)?.get(level.floatState);
        return Array.isArray(support) && support.length === 2 && support.every(Number.isInteger)
            && support[0] >= 1 && support[0] < COLNO && support[1] >= 0 && support[1] < ROWNO
            && support[0] === x && support[1] === y;
    }
    return false;
}

/** C (p2_floating_support, patch 016): whether <x, y> is a pool the floating support keeps dry. */
export const floatingSupport = (x, y) => !!is_pool(x, y) && floatingAt(x, y);
