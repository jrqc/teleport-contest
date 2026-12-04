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
function* pack(monster) {
    for (let obj = monster.minvent; obj; obj = obj.nobj) yield obj;
}

/** Whether <x, y> are integers on the map. */
const onMap = (x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 1 && x < COLNO && y >= 0 && y < ROWNO;

/** api.monster for module `module`. */
export function monsterApi(module) {
    /** Whether `monster` is of a type this module declared. */
    const owned = (monster) => moduleMonsters.get(monster.data.pmidx)?.module === module;

    /** The module's live actor `mid` on the hero's level, or null. */
    function actor(mid) {
        for (let monster = svl.level.monlist; monster; monster = monster.nmon) {
            if (!DEADMONSTER(monster) && monster.m_id === mid) return owned(monster) ? monster : null;
        }
        return null;
    }

    return {
        /** The actor with its hit points, or null. */
        current(mid) {
            const monster = actor(mid);
            return monster && { ...monsterView(monster), hp: monster.mhp, max_hp: monster.mhpmax };
        },

        /** Name the actor (christen_monst) and redraw it. */
        async name(mid, text) {
            const monster = actor(mid);
            if (!monster || typeof text !== 'string' || text === '') return false;
            await christen_monst(monster, cstrFromText(text));
            await newsym(monster.mx, monster.my);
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
            const monster = await makemon(mons[index], x, y, NO.MINVENT | MM.NOMSG | (peaceful === false ? MM.ANGRY : 0));
            if (!monster) return null;
            if (peaceful === true && tame !== true) {
                monster.mpeaceful = 1;
                set_malign(monster);
            }
            if (tame === true && !await tamedog(monster, null, 0)) {
                await mongone(monster);
                return null;
            }
            for (const spec of inventory) await mpickobj(monster, await makeObject(spec));
            return monsterView(monster);
        },

        /** Take the actor away (mongone), its pack dropped first (relobj) when `drop` is true. */
        async remove(mid, drop = false) {
            const monster = actor(mid);
            if (!monster) return false;
            if (drop === true) await relobj(monster, 1, 0);
            await mongone(monster);
            return true;
        },

        /** The actor's top-level items, or []. */
        inventory(mid) {
            const monster = actor(mid);
            return monster ? [...pack(monster)].map(objectView) : [];
        },

        /** Put item `oid` of the actor's pack into its container `containerOid`. */
        async stow(mid, oid, containerOid) {
            const monster = actor(mid);
            if (!monster || oid === containerOid) return false;
            const obj = [...pack(monster)].find((o) => o.o_id === oid);
            const container = [...pack(monster)].find((o) => o.o_id === containerOid);
            if (!obj || !container || !Is_container(container) || container.otyp === BAG_OF_TRICKS
                || moduleObjects.get(container.otyp)?.spec.holds === false || obj.owornmask) return false;
            await obj_extract_self(obj);
            await add_to_container(container, obj);
            container.owt = await weight(container);
            await newsym(monster.mx, monster.my);
            return true;
        },

        /** The actor takes object `oid` from the hero's pack or this level's floor, at any depth. */
        async take(mid, oid) {
            const monster = actor(mid);
            const obj = monster && await takeObject(oid, { hero: true, floor: true });
            if (!obj) return false;
            await mpickobj(monster, obj);
            return true;
        },

        /** A peaceful, untame actor turns hostile. */
        async anger(mid) {
            const monster = actor(mid);
            if (!monster || monster.mtame || !monster.mpeaceful) return false;
            monster.mpeaceful = 0;
            set_malign(monster);
            return true;
        },

        /** The actor flees for 1 to 127 turns (monflee). */
        async flee(mid, turns) {
            const monster = actor(mid);
            if (!monster || !(Number.isInteger(turns) && turns >= 1 && turns <= 127)) return false;
            await monflee(monster, turns, 1, 0);
            return true;
        },

        /**
         * The actor leaves for <x, y> on another level (migrate_to_level, MIGR_EXACT_XY); one
         * already migrating is sent there instead.
         */
        async transfer(mid, levelId, x, y) {
            const level = namedLevel('api.monster.transfer', levelId);
            if (!onMap(x, y)) return false;
            const monster = actor(mid);
            if (monster) {
                const cc = new T.nhcoord();
                cc.x = x, cc.y = y;
                await migrate_to_level(monster, ledger_no(level), MIGR.EXACT_XY, cc);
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
