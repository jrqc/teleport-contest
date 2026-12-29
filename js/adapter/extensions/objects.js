// js/adapter/extensions/objects.js: a module's object operations (phase2/extensions/API.md
// section 5, "Core & Inventory Operations": createObject, with a module artifact too, setLock,
// consume, moveObject, markPrize, sendObject) and the search for an object by its id that
// several operations share. Each is NetHack's own functions in the order API.md gives; none
// draws a random number of its own.
import { cstrFromText } from '../../crt/mem.js';
import { discover_artifact, exist_artifact, p2_artifact_found, p2_artifact_kept, p2_keep_artifact } from '../../nh/artifact.js';
import { gi, svc, svl, u } from '../../nh/decl.js';
import { newsym } from '../../nh/display.js';
import { oname } from '../../nh/do_name.js';
import { MIGR } from '../../nh/dungeon.h.js';
import { on_level } from '../../nh/dungeon.js';
import { $G } from '../../nh/globals.js';
import { ONAME_KNOW_ARTI, ONAME_LEVEL_DEF } from '../../nh/hack.h.js';
import { freeinv, hold_another_object, update_inventory, useup, useupf } from '../../nh/invent.js';
import { add_to_migration, bless, curse, mksobj, obj_extract_self, place_object, splitobj, uncurse, weight } from '../../nh/mkobj.js';
import { Is_box } from '../../nh/obj.macros.js';
import { OBJ } from '../../nh/obj.h.js';
import { BOULDER } from '../../nh/objects.h.js';
import { The, aobjnam } from '../../nh/objnam.js';
import { W } from '../../nh/prop.h.js';
import { ACCESSIBLE } from '../../nh/rm.macros.js';
import { obfree } from '../../nh/shk.js';
import { ACH } from '../../nh/you.h.js';
import { loaded } from './loaded.js';
import { namedLevel } from './levels.js';
import { chain, onMap } from './records.js';
import { moduleArtifacts, moduleObjects, objectType } from './types.js';
import { objectView } from './views.js';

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
    for (const obj of chain(first)) {
        if (obj.o_id === oid) return obj;
        const inside = findIn(obj.cobj, oid);
        if (inside) return inside;
    }
    return null;
}

/** The places an object is looked for, in this order: the first object of each list there. */
const PLACES = {
    hero: () => [gi.invent],
    floor: () => [svl.level.objlist],
    buried: () => [svl.level.buriedobjlist],
    monsters: () => [...chain(svl.level.monlist, 'nmon')].map((monster) => monster.minvent),
};

/** Object `oid` in the places asked for ({ hero, floor, buried, monsters }: true), or null. */
export function findObject(oid, places) {
    if (!Number.isInteger(oid)) return null;
    for (const [place, lists] of Object.entries(PLACES)) {
        if (!places[place]) continue;
        for (const first of lists()) {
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

/** The number of the module artifact api.createObject's spec names, one of the spec's type. */
function artifactOf(spec) {
    for (const [index, { spec: artifact }] of moduleArtifacts) {
        if (artifact.id !== spec.artifact) continue;
        if (artifact.object !== spec.id) throw new TypeError(`api.createObject: artifact ${spec.artifact} is a ${artifact.object}`);
        return index;
    }
    throw new TypeError(`api.createObject: no module artifact ${JSON.stringify(spec.artifact)}`);
}

/**
 * Object `obj` becomes module artifact `index` as a level designer's artifact does (oname with
 * ONAME_LEVEL_DEF | ONAME_KNOW_ARTI), its appearance, enchantment and erosion known and the
 * artifact discovered; unless the artifact exists and is not kept by its module: then `obj` is
 * freed and the answer is false.
 */
async function becomeArtifact(obj, index) {
    const { name } = moduleArtifacts.get(index);
    if (exist_artifact(obj.otyp, name) && !p2_artifact_kept(index)) {
        await obfree(obj, null);
        return false;
    }
    p2_keep_artifact(index, 0, 0);   // made again: no longer kept
    await oname(obj, name, ONAME_LEVEL_DEF | ONAME_KNOW_ARTI);
    obj.dknown = obj.known = obj.rknown = 1;
    await discover_artifact(index);
    return true;
}

/** The ObjectView of what api.createObject made, as API.md describes. */
export async function createObject(spec, x = undefined, y = undefined) {
    const why = badObjectSpec(spec);
    if (why) throw new TypeError(`api.createObject: ${why}`);
    const artifact = spec.artifact === undefined ? null : artifactOf(spec);
    if (x !== undefined && !onMap(x, y)) throw new TypeError(`api.createObject: (${x}, ${y}) is off the map`);
    const obj = await makeObject(spec);
    if (artifact && !await becomeArtifact(obj, artifact)) return null;
    if (x !== undefined) {
        await place_object(obj, x, y);
        await newsym(x, y);
        return objectView(obj);
    }
    // as a newly written scroll is given (write.c)
    const held = await hold_another_object(obj, cstrFromText('Oops!  %s out of your grasp!'), await The(await aobjnam(obj, cstrFromText('slip'))), null);
    return held ? objectView(held) : null;
}

/** The lock states api.setLock sets. */
const LOCKS = {
    locked: { olocked: 1, obroken: 0 },
    unlocked: { olocked: 0, obroken: 0 },
    broken: { olocked: 0, obroken: 1 },
};

/** api.setLock(oid, lock, known?) for module `module`: a box of its own types, wherever it is. */
export async function setLock(module, oid, lock, known = null) {
    if (!Object.hasOwn(LOCKS, lock)) throw new TypeError(`api.setLock: lock is "locked", "unlocked" or "broken", not ${JSON.stringify(lock)}`);
    if (known !== null && typeof known !== 'boolean') throw new TypeError('api.setLock: known is true, false or null');
    const obj = findObject(oid, { hero: true, floor: true, buried: true, monsters: true });
    if (!obj || !Is_box(obj) || moduleObjects.get(obj.otyp)?.module !== module) return false;
    Object.assign(obj, LOCKS[lock]);
    if (known !== null) obj.lknown = known ? 1 : 0;
    let top = obj;
    while (top.where === OBJ.CONTAINED) top = top.ocontainer;
    if (top.where === OBJ.INVENT) await update_inventory();
    else if (top.where === OBJ.FLOOR) await newsym(top.ox, top.oy);
    return true;
}

/**
 * api.consume(oid): use up one of object `oid`, carried unworn, on this level's floor, or inside a
 * container there. A module artifact used up is kept by its module: it still exists.
 */
export async function consume(oid) {
    const obj = findObject(oid, { hero: true, floor: true });
    if (!obj) return false;
    const artifact = moduleArtifacts.has(obj.oartifact) ? obj.oartifact : 0;
    const found = artifact && p2_artifact_found(artifact);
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
    if (artifact) p2_keep_artifact(artifact, 1, found);
    return true;
}

/** The definition of the branch module `module` gives in place of Sokoban, or undefined. */
const branchOf = (module) => loaded.find(({ listing }) => listing.id === module)?.exports.definition;

/** Whether the hero has earned achievement `achievement` (u.uachieved lists them, ended by 0). */
function achieved(achievement) {
    for (const recorded of u.uachieved) {
        if (recorded === 0) return false;
        if (Math.abs(recorded) === achievement) return true;
    }
    return false;
}

/**
 * api.markPrize(oid) for module `module`: object `oid` becomes the prize of the module's branch,
 * as des.object's achievement makes Sokoban's (sp_lev.c create_object). One prize per game.
 */
export function markPrize(module, oid) {
    const prize = svc.context.achieveo;
    const obj = findObject(oid, { hero: true, floor: true, buried: true, monsters: true });
    if (!obj || !branchOf(module) || prize.soko_prize_oid || achieved(ACH.SOKO_PRIZE)) return false;
    prize.soko_prize_oid = obj.o_id;
    prize.soko_prize_otyp = obj.otyp;
    obj.nomerge = 1;
    return true;
}

/**
 * api.sendObject(oid, levelId) for module `module`: object `oid`, loose on this level's floor or
 * in a container there, leaves for level `levelId` of the module's branch as ship_object()
 * (dokick.c) sends what falls through a trap door, to land whole at a random spot there when the
 * hero next arrives (obj_delivery).
 */
export async function sendObject(module, oid, levelId) {
    if (!branchOf(module)?.levels.some((level) => level.id === levelId)) {
        throw new TypeError(`api.sendObject: no level ${JSON.stringify(levelId)} in the module's branch`);
    }
    const level = namedLevel('api.sendObject', levelId);
    if (on_level(level, u.uz) || !findObject(oid, { floor: true })) return false;
    const obj = await takeObject(oid, { floor: true });
    await add_to_migration(obj);
    obj.ox = level.dnum;
    obj.oy = level.dlevel;
    obj.owornmask = MIGR.RANDOM | MIGR.NOBREAK;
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
