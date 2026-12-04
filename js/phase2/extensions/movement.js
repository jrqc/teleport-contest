// js/phase2/extensions/movement.js: the operations that move a monster or the hero (phase2/
// extensions/API.md section 5: api.step, api.shove, api.teleport, api.hurtle). They work on
// any monster of the hero's level, whoever owns it.
import { svl, u } from '../../nh/decl.js';
import { newsym } from '../../nh/display.js';
import { COLNO, ROWNO } from '../../nh/global.h.js';
import { TELEDS } from '../../nh/hack.h.js';
import { hurtle as nativeHurtle } from '../../nh/dothrow.js';
import { DEADMONSTER } from '../../nh/monst.macros.js';
import { ACCESSIBLE, IS_DOOR, m_at } from '../../nh/rm.macros.js';
import { goodpos, rloc_to, teleds } from '../../nh/teleport.js';
import { place_monster } from '../../nh/steed.js';
import { floatingAt } from './water.js';

/** Whether <x, y> are integers on the map. */
const onMap = (x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 1 && x < COLNO && y >= 0 && y < ROWNO;

/** The live monster `mid` of the hero's level, or null. */
function liveMonster(mid) {
    for (let monster = svl.level.monlist; monster; monster = monster.nmon) if (!DEADMONSTER(monster) && monster.m_id === mid) return monster;
    return null;
}

/** Whether NetHack would not let a module move `monster`: a long worm, trapped, ridden or holding the hero. */
const held = (monster) => !!monster.wormno || !!monster.mtrapped || monster === u.usteed || monster === u.ustuck;

/** The square distance from <x1, y1> to <x2, y2> (dist2). */
const dist2 = (x1, y1, x2, y2) => (x1 - x2) ** 2 + (y1 - y2) ** 2;

/**
 * api.step(mid, x, y): one step toward <x, y>, the nearest neighbor in row-major order (the
 * earlier wins a tie), no diagonal through a doorway. No trap, liquid or track effect.
 */
export async function step(mid, x, y) {
    const monster = liveMonster(mid);
    if (!monster || held(monster)) return false;
    const { mx, my } = monster;
    let best = dist2(mx, my, x, y), to = null;
    for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
            const nx = mx + dx, ny = my + dy;
            if (!onMap(nx, ny) || !await goodpos(nx, ny, monster, 0)) continue;
            if (dx && dy && (IS_DOOR(svl.level.locations[mx][my].typ) || IS_DOOR(svl.level.locations[nx][ny].typ))) continue;
            const d = dist2(nx, ny, x, y);
            if (d < best) best = d, to = [nx, ny];
        }
    }
    if (!to) return false;
    svl.level.monsters[mx][my] = null;   // remove_monster
    await place_monster(monster, ...to);
    await newsym(mx, my);
    await newsym(...to);
    return true;
}

/** api.shove(mid, x, y): the monster put at exactly <x, y> as rloc_to places a relocated one. */
export async function shove(mid, x, y) {
    const monster = liveMonster(mid);
    if (!monster || held(monster) || !onMap(x, y) || (x === u.ux && y === u.uy) || (x === monster.mx && y === monster.my)
        || !await goodpos(x, y, monster, 0)) return false;
    await rloc_to(monster, x, y);
    return true;
}

/** api.teleport(x, y): the hero teleports within the level as teleds(x, y, TELEDS_NO_FLAGS). */
export async function teleport(x = undefined, y = undefined) {
    if (x === undefined && y === undefined) throw new TypeError('api.teleport(): a random landing is not supported by this host yet');
    if (!onMap(x, y)) throw new TypeError(`api.teleport(${x}, ${y}): the square is off the map`);
    if (!(ACCESSIBLE(svl.level.locations[x][y].typ) || floatingAt(x, y)) || m_at(x, y)) return false;
    await teleds(x, y, TELEDS.NO_FLAGS);
    return true;
}

/** api.hurtle(dx, dy, distance): native hurtle(dx, dy, distance, FALSE). */
export async function hurtle(dx, dy, distance) {
    await nativeHurtle(dx, dy, distance, 0);
}
