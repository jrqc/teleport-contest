// js/adapter/extensions/movement.js: the operations that move a monster or the hero (phase2/
// extensions/API.md section 5: api.step, api.shove, api.teleport, api.hurtle, api.transfer).
// They work on any monster of the hero's level, whoever owns it.
import { cstrFromText } from '../../crt/mem.js';
// state outside the engine that undo captures and restores (js/crt/statics.js)
import { statics as undoable } from '../../crt/statics.js';
import { svl, u } from '../../nh/decl.js';
import { newsym } from '../../nh/display.js';
import { schedule_goto } from '../../nh/do.js';
import { on_level, u_on_newpos } from '../../nh/dungeon.js';
import { TELEDS } from '../../nh/hack.h.js';
import { p2_teleport_rndspot } from '../../nh/mkmaze.js';
import { hurtle as nativeHurtle } from '../../nh/dothrow.js';
import { impossible } from '../../nh/pline.js';
import { ACCESSIBLE, IS_DOOR, m_at } from '../../nh/rm.macros.js';
import { enexto, goodpos, rloc_to, teleds } from '../../nh/teleport.js';
import { place_monster } from '../../nh/steed.js';
import * as T from '../../nh/types.js';
import { UTOTYPE } from '../../nh/you.h.js';
import { namedLevel } from './levels.js';
import { redoVision } from './map.js';
import { liveMonster, onMap } from './records.js';
import { floatingAt } from './water.js';

/** Whether NetHack would not let a module move `monster`: a long worm, trapped, ridden or holding the hero. */
/** goodpos() with no GP_ flags; hurtle() told not to say how far the hero flies. */
const NO_GOODPOS_FLAGS = 0, QUIETLY = 0;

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
            if (!onMap(nx, ny) || !await goodpos(nx, ny, monster, NO_GOODPOS_FLAGS)) continue;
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
        || !await goodpos(x, y, monster, NO_GOODPOS_FLAGS)) return false;
    await rloc_to(monster, x, y);
    return true;
}

/**
 * api.teleport(x, y): the hero teleports within the level as teleds(x, y, TELEDS_NO_FLAGS).
 * api.teleport(): to where an arrival from below lands (c-patch 019, p2_teleport_rndspot).
 */
export async function teleport(x = undefined, y = undefined) {
    if (x === undefined && y === undefined) return !!await p2_teleport_rndspot();
    if (!onMap(x, y)) throw new TypeError(`api.teleport(${x}, ${y}): the square is off the map`);
    if (!(ACCESSIBLE(svl.level.locations[x][y].typ) || floatingAt(x, y)) || m_at(x, y)) return false;
    await teleds(x, y, TELEDS.NO_FLAGS);
    return true;
}

/** api.hurtle(dx, dy, distance): native hurtle(dx, dy, distance, FALSE). */
export async function hurtle(dx, dy, distance) {
    await nativeHurtle(dx, dy, distance, QUIETLY);
}

/** The square api.transfer lands the hero on, while its move is pending: { dnum, dlevel, at: [x, y] | null }, or null. */
let pendingTransfer = null;
undoable('extensions/movement', () => ({ pendingTransfer }), (saved) => { pendingTransfer = saved.pendingTransfer; });

/**
 * api.transfer(levelId, message, at?): at the end of the command the hero moves to level
 * `levelId` as a level teleport takes him (schedule_goto, then deferred_goto's goto_level), is
 * put on square `at` if given (transferLanding), and `message` is printed ("" prints nothing).
 * False while another transfer is pending.
 */
export async function transfer(levelId, message, at = undefined) {
    const level = namedLevel('api.transfer', levelId);
    if (on_level(level, u.uz)) throw new TypeError(`api.transfer: ${JSON.stringify(levelId)} is the hero's level`);
    if (typeof message !== 'string') throw new TypeError('api.transfer: message is a string');
    if (at !== undefined && !(Array.isArray(at) && at.length === 2 && onMap(at[0], at[1]))) {
        throw new TypeError('api.transfer: at is [x, y], a square of the map');
    }
    if (pendingTransfer && u.utotype) return false;
    pendingTransfer = { dnum: level.dnum, dlevel: level.dlevel, at: at === undefined ? null : [at[0], at[1]] };
    await schedule_goto(level, UTOTYPE.NONE, null, message ? cstrFromText(message) : null);
    return true;
}

/**
 * C (deferred_goto, c-patch 022): after goto_level() and its level_travel listeners, the hero
 * moves to the square api.transfer asked for, if no monster is there and the hero can stand
 * there, else to the nearest square that will do (enexto); both squares are redrawn and vision
 * recomputed.
 */
export async function transferLanding() {
    const transfer = pendingTransfer;
    pendingTransfer = null;
    if (!transfer?.at || u.uz.dnum !== transfer.dnum || u.uz.dlevel !== transfer.dlevel) return;
    let [x, y] = transfer.at;
    if (m_at(x, y) || !(ACCESSIBLE(svl.level.locations[x][y].typ) || floatingAt(x, y))) {
        const nearest = new T.nhcoord();
        if (!await enexto(nearest, x, y, null)) {
            await impossible(cstrFromText('extension hero transfer could not use its requested landing'));
            return;
        }
        [x, y] = [nearest.x, nearest.y];
    }
    const [fromX, fromY] = [u.ux, u.uy];
    await u_on_newpos(x, y);
    await newsym(fromX, fromY);
    await newsym(x, y);
    await redoVision();
}
