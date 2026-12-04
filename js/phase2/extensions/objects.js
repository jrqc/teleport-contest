// js/phase2/extensions/objects.js: a module's object operations (phase2/extensions/API.md
// section 5, "Core & Inventory Operations": createObject, setLock, consume, moveObject) and
// the search for an object by its id that several operations share. Each is NetHack's own
// functions in the order API.md gives; none draws a random number of its own.
import { lit } from '../../crt/mem.js';
import { gi, svl } from '../../nh/decl.js';
import { newsym } from '../../nh/display.js';
import { $G } from '../../nh/globals.js';
import { COLNO, ROWNO } from '../../nh/global.h.js';
import { freeinv, hold_another_object, update_inventory, useup, useupf } from '../../nh/invent.js';
import { bless, curse, mksobj, obj_extract_self, place_object, splitobj, uncurse, weight } from '../../nh/mkobj.js';
import { Is_box } from '../../nh/obj.macros.js';
import { OBJ } from '../../nh/obj.h.js';
import { BOULDER } from '../../nh/objects.h.js';
import { The, aobjnam } from '../../nh/objnam.js';
import { W } from '../../nh/prop.h.js';
import { ACCESSIBLE } from '../../nh/rm.macros.js';
import { obfree } from '../../nh/shk.js';
import { moduleObjects, objectType } from './types.js';
import { objectView } from './views.js';

/** Whether <x, y> are integers on the map. */
const onMap = (x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 1 && x < COLNO && y >= 0 && y < ROWNO;

/** An object spec's explicit fields, as api.createObject and create's inventory take them. */
const BUC = { blessed: bless, cursed: curse, uncursed: uncurse };

/** Why an object spec ({ id, quantity?, spe?, buc? }) is refused, or null. */
export function badObjectSpec(spec) {
    if (objectType(spec?.id) === undefined) return `no object type ${JSON.stringify(spec?.id)}`;
    if (spec.quantity !== undefined && !(Number.isInteger(spec.quantity) && spec.quantity >= 1)) return 'quantity is an integer from 1';
    if (spec.spe !== undefined && !(Number.isInteger(spec.spe) && spec.spe >= -127 && spec.spe <= 127)) return 'spe is an integer from -127 to 127';
    if (spec.buc !== undefined && !Object.hasOwn(BUC, spec.buc)) return 'buc is "blessed", "uncursed" or "cursed"';
    return null;
}

/** mksobj(otyp, FALSE, FALSE) with the spec's quantity, spe and BUC (no random number of their own). */
export async function makeObject(spec) {
    const obj = await mksobj(objectType(spec.id), 0, 0);
    if (spec.quantity !== undefined) obj.quan = spec.quantity;
    if (spec.spe !== undefined) obj.spe = spec.spe;
    if (spec.buc !== undefined) await BUC[spec.buc](obj);
    obj.owt = await weight(obj);
    return obj;
}

/** The object `oid` in the chain from `first`, or inside a container there at any depth; or null. */
function findIn(first, oid) {
    for (let obj = first; obj; obj = obj.nobj) {
        if (obj.o_id === oid) return obj;
        const inside = obj.cobj && findIn(obj.cobj, oid);
        if (inside) return inside;
    }
    return null;
}

/** The places an object is looked for, in this order. */
const PLACES = {
    hero: () => gi.invent,
    floor: () => svl.level.objlist,
    buried: () => svl.level.buriedobjlist,
    monsters: () => {
        const packs = [];
        for (let monster = svl.level.monlist; monster; monster = monster.nmon) if (monster.minvent) packs.push(monster.minvent);
        return packs;
    },
};

/** Object `oid` in the places asked for ({ hero, floor, buried, monsters }: true), or null. */
export function findObject(oid, places) {
    if (!Number.isInteger(oid)) return null;
    for (const [place, chains] of Object.entries(PLACES)) {
        if (!places[place]) continue;
        for (const first of [chains()].flat()) {
            const obj = findIn(first, oid);
            if (obj) return obj;
        }
    }
    return null;
}

/**
 * Take object `oid` out of where it is, from the hero's pack or this level's floor (`places`),
 * at any depth inside containers there: freeinv for a carried one, else obj_extract_self (the
 * containers' weights follow). A worn or wielded object is refused: null.
 */
export async function takeObject(oid, places) {
    const obj = findObject(oid, places);
    if (!obj || obj.owornmask) return null;
    if (obj.where === OBJ.INVENT) {
        await freeinv(obj);
    } else {
        const floor = obj.where === OBJ.FLOOR ? [obj.ox, obj.oy] : null;
        await obj_extract_self(obj);
        if (floor) await newsym(...floor);
    }
    return obj;
}

/** The ObjectView of what api.createObject made, as API.md describes. */
export async function createObject(spec, x = undefined, y = undefined) {
    const why = badObjectSpec(spec);
    if (why) throw new TypeError(`api.createObject: ${why}`);
    if (spec.artifact !== undefined) throw new TypeError('api.createObject: artifacts are not supported by this host yet');
    if (x !== undefined && !onMap(x, y)) throw new TypeError(`api.createObject: (${x}, ${y}) is off the map`);
    const obj = await makeObject(spec);
    if (x !== undefined) {
        await place_object(obj, x, y);
        await newsym(x, y);
        return objectView(obj);
    }
    // as a newly written scroll is given (write.c)
    const held = await hold_another_object(obj, lit('Oops!  %s out of your grasp!'), await The(await aobjnam(obj, lit('slip'))), null);
    return held ? objectView(held) : null;
}

/** The lock states api.setLock sets: olocked, obroken. */
const LOCKS = { locked: [1, 0], unlocked: [0, 0], broken: [0, 1] };

/** api.setLock(oid, lock, known?) for module `module`: a box of its own types, wherever it is. */
export async function setLock(module, oid, lock, known = null) {
    if (!Object.hasOwn(LOCKS, lock)) throw new TypeError(`api.setLock: lock is "locked", "unlocked" or "broken", not ${JSON.stringify(lock)}`);
    if (known !== null && typeof known !== 'boolean') throw new TypeError('api.setLock: known is true, false or null');
    const obj = findObject(oid, { hero: true, floor: true, buried: true, monsters: true });
    if (!obj || !Is_box(obj) || moduleObjects.get(obj.otyp)?.module !== module) return false;
    [obj.olocked, obj.obroken] = LOCKS[lock];
    if (known !== null) obj.lknown = known ? 1 : 0;
    let top = obj;
    while (top.where === OBJ.CONTAINED) top = top.ocontainer;
    if (top.where === OBJ.INVENT) await update_inventory();
    else if (top.where === OBJ.FLOOR) await newsym(top.ox, top.oy);
    return true;
}

/** api.consume(oid): use up one of object `oid`, carried unworn, on this level's floor, or inside a container there. */
export async function consume(oid) {
    const obj = findObject(oid, { hero: true, floor: true });
    if (!obj) return false;
    if (obj.where === OBJ.INVENT) {
        if (obj.owornmask & ~(W.WEP | W.SWAPWEP | W.QUIVER)) return false;   // worn
        await useup(obj);
    } else if (obj.where === OBJ.FLOOR) {
        await useupf(obj, 1);
    } else {
        const one = obj.quan > 1 ? await splitobj(obj, 1) : obj;
        await obj_extract_self(one);
        await obfree(one, null);
    }
    return true;
}

/** api.moveObject(oid, x, y): a floor stack of this level moved to open ground. */
export async function moveObject(oid, x, y) {
    if (!onMap(x, y)) return false;
    const obj = findObject(oid, { floor: true });
    if (!obj || obj.where !== OBJ.FLOOR || obj.otyp === BOULDER || obj === $G.uball || obj === $G.uchain
        || !ACCESSIBLE(svl.level.locations[x][y].typ)) return false;
    const [ox, oy] = [obj.ox, obj.oy];
    await obj_extract_self(obj);
    await place_object(obj, x, y);
    await newsym(ox, oy);
    await newsym(x, y);
    return true;
}
