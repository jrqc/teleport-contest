// js/adapter/extensions/records.js: walking NetHack's records for the module API: the squares of
// the map, and the linked lists of objects, monsters and traps.
import { svl } from '../../nh/decl.js';
import { COLNO, ROWNO } from '../../nh/global.h.js';
import { DEADMONSTER } from '../../nh/monst.macros.js';

/** Whether <x, y> are integers on the map (column 0 is never a square of it). */
export const onMap = (x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 1 && x < COLNO && y >= 0 && y < ROWNO;

/** The records of a linked list, from `first` along field `link` (objects: nobj, nexthere; monsters: nmon; traps: ntrap). */
export function* chain(first, link = 'nobj') {
    for (let record = first; record; record = record[link]) yield record;
}

/** The living monsters of the hero's level, in fmon order. */
export function* liveMonsters() {
    for (const monster of chain(svl.level.monlist, 'nmon')) if (!DEADMONSTER(monster)) yield monster;
}

/** The living monster `mid` of the hero's level, or null. */
export function liveMonster(mid) {
    for (const monster of liveMonsters()) if (monster.m_id === mid) return monster;
    return null;
}
