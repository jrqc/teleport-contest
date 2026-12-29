// js/adapter/extensions/api.js: the `api` object a module's install(api) receives (phase2/
// extensions/API.md, sections 1 to 5). One per module: its state and its listeners are its
// own. The operations are added here as the host comes to provide them.
import { svm } from '../../nh/decl.js';
import { p2_rn2 } from '../../nh/rnd.js';
import { displayRn2, hero, message, monsterAt, monsters, objectsAt, passage, yn } from './core.js';
import { onApi } from './events.js';
import { mapApi } from './map.js';
import { monsterApi } from './monsters.js';
import { hurtle, shove, step, teleport, transfer } from './movement.js';
import { consume, createObject, markPrize, moveObject, sendObject, setLock } from './objects.js';
import { desApi, selectionApi } from './levels.js';
import { stateApi } from './persistence.js';

/** api.rn2(n): rn2(n) from the gameplay PRNG, for n from 1 up (rn2 checks nothing more). */
function rn2(n) {
    if (!Number.isInteger(n) || n < 1 || n > 0x7fffffff) throw new TypeError(`api.rn2(${n}): n must be an integer from 1 to 2147483647`);
    return p2_rn2(n);
}

/** The api of the module listed as `listing` (from its module.json). */
export function moduleApi(listing) {
    return {
        state: stateApi(listing.id),
        on: onApi(listing.id),
        des: desApi(),
        selection: selectionApi(),
        map: mapApi(),
        monster: monsterApi(listing.id),
        rn2,
        moves: () => Number(svm.moves),
        hero,
        monsters,
        monsterAt,
        objects_at: objectsAt,
        displayRn2,
        pline: message,
        yn,
        passage,
        createObject,
        setLock: (oid, lock, known) => setLock(listing.id, oid, lock, known),
        consume,
        moveObject,
        markPrize: (oid) => markPrize(listing.id, oid),
        sendObject: (oid, levelId) => sendObject(listing.id, oid, levelId),
        step,
        shove,
        teleport,
        transfer,
        hurtle,
    };
}
