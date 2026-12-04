// js/phase2/extensions/monsters.js: a module's monster operations, api.monster.* (phase2/
// extensions/API.md section 5, "Monster Operations"). An actor is a live monster of a type the
// calling module declared, on the hero's level (transfer also finds one already migrating).
// Each operation is NetHack's own functions in the order API.md gives.
import { cstrFromText } from '../../crt/mem.js';
import { gm, svl } from '../../nh/decl.js';
import { newsym } from '../../nh/display.js';
import { christen_monst } from '../../nh/do_name.js';
import { migrate_to_level, tamedog } from '../../nh/dog.js';
import { MIGR } from '../../nh/dungeon.h.js';
import { ledger_no } from '../../nh/dungeon.js';
import { COLNO, ROWNO } from '../../nh/global.h.js';
import { GP, MM, NO } from '../../nh/hack.h.js';
import { makemon, set_malign } from '../../nh/makemon.js';
import { add_to_container, obj_extract_self, weight } from '../../nh/mkobj.js';
import { mongone } from '../../nh/mon.js';
import { monflee } from '../../nh/monmove.js';
import { DEADMONSTER } from '../../nh/monst.macros.js';
import { mons } from '../../nh/monst.js';
import { Is_container } from '../../nh/obj.macros.js';
import { BAG_OF_TRICKS } from '../../nh/objects.h.js';
import { mpickobj, relobj } from '../../nh/steal.js';
import { goodpos } from '../../nh/teleport.js';
import * as T from '../../nh/types.js';
import { namedLevel } from './levels.js';
import { badObjectSpec, makeObject, takeObject } from './objects.js';
import { moduleMonsters, moduleObjects, typeIndex } from './types.js';
import { monsterView, objectView } from './views.js';

/** The objects of a monster's pack, top level, in minvent order. */
function* pack(mtmp) {
    for (let obj = mtmp.minvent; obj; obj = obj.nobj) yield obj;
}

/** Whether <x, y> are integers on the map. */
const onMap = (x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 1 && x < COLNO && y >= 0 && y < ROWNO;

/** api.monster for module `module`. */
export function monsterApi(module) {
    /** Whether `mtmp` is of a type this module declared. */
    const owned = (mtmp) => moduleMonsters.get(mtmp.data.pmidx)?.module === module;

    /** The module's live actor `mid` on the hero's level, or null. */
    function actor(mid) {
        for (let mtmp = svl.level.monlist; mtmp; mtmp = mtmp.nmon) {
            if (!DEADMONSTER(mtmp) && mtmp.m_id === mid) return owned(mtmp) ? mtmp : null;
        }
        return null;
    }

    return {
        /** The actor with its hit points, or null. */
        current(mid) {
            const mtmp = actor(mid);
            return mtmp && { ...monsterView(mtmp), hp: mtmp.mhp, max_hp: mtmp.mhpmax };
        },

        /** Name the actor (christen_monst) and redraw it. */
        async name(mid, text) {
            const mtmp = actor(mid);
            if (!mtmp || typeof text !== 'string' || text === '') return false;
            await christen_monst(mtmp, cstrFromText(text));
            await newsym(mtmp.mx, mtmp.my);
            return true;
        },

        /** Make one of the module's monsters at exactly <x, y>, or null when the square will not do. */
        async create({ id, peaceful, tame, inventory = [] }, x, y) {
            const index = typeIndex(moduleMonsters, id);
            if (index === undefined || moduleMonsters.get(index).module !== module) throw new TypeError(`api.monster.create: ${JSON.stringify(id)} is no monster type of this module`);
            if (!onMap(x, y)) throw new TypeError(`api.monster.create: (${x}, ${y}) is off the map`);
            if (!Array.isArray(inventory)) throw new TypeError('api.monster.create: inventory is a list of object specs');
            for (const spec of inventory) {
                const why = badObjectSpec(spec);
                if (why) throw new TypeError(`api.monster.create: inventory: ${why}`);
            }
            const probe = new T.monst();
            probe.data = mons[index];
            if (!await goodpos(x, y, probe, GP.AVOID_MONPOS)) return null;
            const mtmp = await makemon(mons[index], x, y, NO.MINVENT | MM.NOMSG | (peaceful === false ? MM.ANGRY : 0));
            if (!mtmp) return null;
            if (peaceful === true && tame !== true) {
                mtmp.mpeaceful = 1;
                set_malign(mtmp);
            }
            if (tame === true && !await tamedog(mtmp, null, 0)) {
                await mongone(mtmp);
                return null;
            }
            for (const spec of inventory) await mpickobj(mtmp, await makeObject(spec));
            return monsterView(mtmp);
        },

        /** Take the actor away (mongone), its pack dropped first (relobj) when `drop` is true. */
        async remove(mid, drop = false) {
            const mtmp = actor(mid);
            if (!mtmp) return false;
            if (drop === true) await relobj(mtmp, 1, 0);
            await mongone(mtmp);
            return true;
        },

        /** The actor's top-level items, or []. */
        inventory(mid) {
            const mtmp = actor(mid);
            return mtmp ? [...pack(mtmp)].map(objectView) : [];
        },

        /** Put item `oid` of the actor's pack into its container `containerOid`. */
        async stow(mid, oid, containerOid) {
            const mtmp = actor(mid);
            if (!mtmp || oid === containerOid) return false;
            const obj = [...pack(mtmp)].find((o) => o.o_id === oid);
            const container = [...pack(mtmp)].find((o) => o.o_id === containerOid);
            if (!obj || !container || !Is_container(container) || container.otyp === BAG_OF_TRICKS
                || moduleObjects.get(container.otyp)?.spec.holds === false || obj.owornmask) return false;
            await obj_extract_self(obj);
            await add_to_container(container, obj);
            container.owt = await weight(container);
            await newsym(mtmp.mx, mtmp.my);
            return true;
        },

        /** The actor takes object `oid` from the hero's pack or this level's floor, at any depth. */
        async take(mid, oid) {
            const mtmp = actor(mid);
            const obj = mtmp && await takeObject(oid, { hero: true, floor: true });
            if (!obj) return false;
            await mpickobj(mtmp, obj);
            return true;
        },

        /** A peaceful, untame actor turns hostile. */
        async anger(mid) {
            const mtmp = actor(mid);
            if (!mtmp || mtmp.mtame || !mtmp.mpeaceful) return false;
            mtmp.mpeaceful = 0;
            set_malign(mtmp);
            return true;
        },

        /** The actor flees for 1 to 127 turns (monflee). */
        async flee(mid, turns) {
            const mtmp = actor(mid);
            if (!mtmp || !(Number.isInteger(turns) && turns >= 1 && turns <= 127)) return false;
            await monflee(mtmp, turns, 1, 0);
            return true;
        },

        /**
         * The actor leaves for <x, y> on another level (migrate_to_level, MIGR_EXACT_XY); one
         * already migrating is sent there instead.
         */
        async transfer(mid, levelId, x, y) {
            const level = namedLevel('api.monster.transfer', levelId);
            if (!onMap(x, y)) return false;
            const mtmp = actor(mid);
            if (mtmp) {
                const cc = new T.nhcoord();
                cc.x = x, cc.y = y;
                await migrate_to_level(mtmp, ledger_no(level), MIGR.EXACT_XY, cc);
                return true;
            }
            for (let migrant = gm.migrating_mons; migrant; migrant = migrant.nmon) {
                if (migrant.m_id !== mid || !owned(migrant)) continue;
                // the fields migrate_to_level overloads (dog.c): only the destination changes
                migrant.mux = level.dnum, migrant.muy = level.dlevel;
                migrant.mtrack[1].x = x, migrant.mtrack[1].y = y;
                migrant.mtrack[0].x = MIGR.EXACT_XY;
                return true;
            }
            return false;
        },
    };
}
