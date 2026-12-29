// js/adapter/extensions/map.js: a module's map operations, api.map.* (phase2/extensions/API.md
// section 5, "Map Operations"). Coordinates are absolute; a square off the map is a TypeError.
// None spends a turn or draws a gameplay random number.
//
// The mirrors (reflect, unreflect) are display overlays: a target square shows what stands at
// its source square. They belong to the hero's level, end when the hero leaves it (after the
// level_leave listeners), and are part of the undo state. NetHack draws them (patch 013):
// show_glyph asks for a square's source and draws what stands there; flush_screen draws every
// target again.
import { cstrToText } from '../../crt/mem.js';
// state outside the engine that undo captures and restores (js/crt/statics.js)
import { statics as undoable } from '../../crt/statics.js';
import { levltyp_to_name } from '../../nh/cmd.js';
import { gf, gv, svl, u } from '../../nh/decl.js';
import { skip_premap_detect } from '../../nh/detect.js';
import { liquid_flow } from '../../nh/dig.js';
import { map_background, map_object, map_trap, newsym, show_glyph } from '../../nh/display.js';
import { COLNO, ROWNO } from '../../nh/global.h.js';
import { pooleffects } from '../../nh/hack.js';
import { sobj_at } from '../../nh/invent.js';
import { obstructed } from '../../nh/lock.js';
import { set_levltyp } from '../../nh/mkmaze.js';
import { minliquid } from '../../nh/mon.js';
import { splev_typ2chr } from '../../nh/nhlua.js';
import { BOULDER } from '../../nh/objects.h.js';
import { AM } from '../../nh/align.h.js';
import { D, DOOR, F_LOOTED, F_WARNED, HWALL, IRONBARS, MOAT, POOL, ROOM, CORR, SDOOR, STONE, SVALL, TREE,
    TREE_LOOTED, TREE_SWARM, T_LOOTED, VWALL } from '../../nh/rm.h.js';
import { S } from '../../nh/defsym.h.js';
import { IS_ALTAR, IS_DOOR, IS_FOUNTAIN, IS_SINK, IS_THRONE, IS_WALL, m_at } from '../../nh/rm.macros.js';
import { stairway_at } from '../../nh/stairs.js';
import { t_at } from '../../nh/trap.js';
import { TEMP_LIT } from '../../nh/vision.h.js';
import { recalc_block_point, vision_recalc } from '../../nh/vision.js';
import { cansee } from '../../nh/vision.macros.js';
import { setDescription } from './descriptions.js';
import { permuteRectangles } from './permute.js';
import { floatingAt } from './water.js';

/** A square of the map: x + y * COLNO. */
const squareOf = (x, y) => x + y * COLNO;

/** The square <x, y>, or a TypeError naming the operation. */
function square(operation, x, y) {
    if (!(Number.isInteger(x) && Number.isInteger(y) && x >= 1 && x < COLNO && y >= 0 && y < ROWNO)) {
        throw new TypeError(`api.map.${operation}(${x}, ${y}): the square is off the map`);
    }
    return svl.level.locations[x][y];
}

/** The doors' and furniture's flags of a square, as nhl_getmap (nhlua.c) gives them. */
function cellFlags(location, x, y) {
    const { typ, flags } = location;
    if (IS_DOOR(typ)) {
        return { nodoor: flags === D.NODOOR, broken: !!(flags & D.BROKEN), isopen: !!(flags & D.ISOPEN),
            closed: !!(flags & D.CLOSED), locked: !!(flags & D.LOCKED), trapped: !!(flags & D.TRAPPED) };
    }
    if (IS_ALTAR(typ)) return { shrine: !!(flags & AM.SHRINE) };
    if (IS_THRONE(typ)) return { looted: !!(flags & T_LOOTED) };
    if (typ === TREE) return { looted: !!(flags & TREE_LOOTED), swarm: !!(flags & TREE_SWARM) };
    if (IS_FOUNTAIN(typ)) return { looted: !!(flags & F_LOOTED), warned: !!(flags & F_WARNED) };
    if (IS_SINK(typ)) return { pudding: !!(flags & S.LPUDDING), dishwasher: !!(flags & S.LDWASHER), ring: !!(flags & S.LRING) };
    const stairway = stairway_at(x, y);
    return stairway ? { up: !!stairway.up } : {};   // stairs and ladders: beyond nhl_getmap
}

/** api.map.getmap(x, y): the square's record, as nhl_getmap (nhlua.c) makes it. */
export function getmap(x, y) {
    const location = square('getmap', x, y);
    return {
        glyph: location.glyph,
        typ: location.typ,
        typ_name: cstrToText(levltyp_to_name(location.typ)),
        mapchr: String.fromCharCode(splev_typ2chr(location.typ)),
        seenv: location.seenv,
        horizontal: !!location.horizontal,
        lit: !!location.lit,
        waslit: !!location.waslit,
        roomno: location.roomno,
        edge: !!location.edge,
        candig: !!location.candig,
        has_trap: !!t_at(x, y),
        flags: cellFlags(location, x, y),
    };
}

/** vision_recalc()'s control for an ordinary recalculation (vision.c). */
const NORMAL_VISION = 0;

/** Vision worked out again for the whole level, after the terrain or the hero's square changed. */
export async function redoVision() {
    gv.vision_full_recalc = 1;
    await vision_recalc(NORMAL_VISION);
}

/** api.map.canSee(x, y): whether the hero sees <x, y> now, vision brought up to date first. */
export async function canSee(x, y) {
    square('canSee', x, y);
    if (gv.vision_full_recalc) await vision_recalc(NORMAL_VISION);
    return !!cansee(x, y);
}

/** api.map.isLit(x, y): lit by itself, or by a light source reaching it (vision's TEMP_LIT). */
export function isLit(x, y) {
    return !!square('isLit', x, y).lit || !!(gv.viz_array.get(y).get(x) & TEMP_LIT);
}

/**
 * api.map.reveal(x1, y1, x2, y2): the rectangle mapped as premap_detect (detect.c) maps a
 * level, but a square in sight keeps its waslit; then the squares in sight, and the hero's,
 * are drawn again.
 */
export async function reveal(x1, y1, x2, y2) {
    square('reveal', x1, y1), square('reveal', x2, y2);
    if (x1 > x2 || y1 > y2) throw new TypeError(`api.map.reveal(${x1}, ${y1}, ${x2}, ${y2}): the corners are out of order`);
    for (let x = x1; x <= x2; x++) {
        for (let y = y1; y <= y2; y++) {
            if (skip_premap_detect(x, y)) continue;
            const location = svl.level.locations[x][y];
            location.seenv = SVALL;
            if (!cansee(x, y)) location.waslit = 1;
            if (location.typ === SDOOR) location.flags = 0;   // wall_info: see rm.h
            await map_background(x, y, 1);
            const boulder = sobj_at(BOULDER, x, y);
            if (boulder) await map_object(boulder, 1);
        }
    }
    for (let trap = gf.ftrap; trap; trap = trap.ntrap) {
        if (trap.tx < x1 || trap.tx > x2 || trap.ty < y1 || trap.ty > y2) continue;
        trap.tseen = 1;
        await map_trap(trap, 1);
    }
    for (let x = x1; x <= x2; x++) {
        for (let y = y1; y <= y2; y++) if (cansee(x, y) || (x === u.ux && y === u.uy)) await newsym(x, y);
    }
    if (u.ux < x1 || u.ux > x2 || u.uy < y1 || u.uy > y2) await newsym(u.ux, u.uy);
}

/** api.map.setDescription(x, y, text, color?, glyph?): whether anything changed. */
export async function describe(x, y, text, color = undefined, glyph = undefined) {
    square('setDescription', x, y);
    const changed = setDescription(x, y, { text, color: color ?? undefined, glyph: glyph ?? undefined });
    await newsym(x, y);
    return changed;
}

/** The terrain and door state each kind of api.map.setStructure builds. */
const STRUCTURES = {
    'vertical wall': [VWALL, 0], 'horizontal wall': [HWALL, 0], 'iron bars': [IRONBARS, 0],
    'secret door': [SDOOR, 0], 'closed door': [DOOR, D.CLOSED], 'locked door': [DOOR, D.LOCKED],
    'open door': [DOOR, D.ISOPEN],
};
const REBUILDABLE = new Set([STONE, VWALL, HWALL, SDOOR, DOOR, IRONBARS, ROOM, CORR, POOL, MOAT]);

/** Whether anything but the floor lies at <x, y>: the hero, a monster, an object. */
const occupied = (x, y) => (u.ux === x && u.uy === y) || !!m_at(x, y) || !!svl.level.objects[x][y];

/** api.map.setStructure(x, y, kind): rebuild the square as a wall, bars or a door; whether it did. */
export async function setStructure(x, y, kind) {
    const location = square('setStructure', x, y);
    if (!Object.hasOwn(STRUCTURES, kind)) throw new TypeError(`api.map.setStructure: no structure kind ${JSON.stringify(kind)}`);
    const [typ, doormask] = STRUCTURES[kind];
    if (!REBUILDABLE.has(location.typ)) return false;
    if ((location.typ === POOL || location.typ === MOAT) && (occupied(x, y) || floatingAt(x, y))) return false;
    if (location.typ === typ && location.flags === doormask) return false;
    if (kind !== 'open door' && ((u.ux === x && u.uy === y) || await obstructed(x, y, 1))) return false;
    await set_levltyp(x, y, typ);
    location.flags = doormask;
    const wall = (wx, wy) => wx >= 0 && wx < COLNO && wy >= 0 && wy < ROWNO && IS_WALL(svl.level.locations[wx][wy].typ);
    if (typ === DOOR || typ === SDOOR) {
        location.horizontal = (wall(x - 1, y) || wall(x + 1, y)) && !(wall(x, y - 1) && wall(x, y + 1)) ? 1 : 0;
    } else location.horizontal = typ === HWALL ? 1 : 0;
    recalc_block_point(x, y);
    await redoVision();
    await newsym(x, y);
    return true;
}

/** The terrain each kind of api.map.setTerrain makes, and the terrains it converts. */
const TERRAINS = { floor: ROOM, pool: POOL, moat: MOAT };
const CONVERTIBLE = new Set([STONE, ROOM, CORR, POOL, MOAT, VWALL, HWALL]);

/**
 * api.map.setTerrain(x, y, kind): make the square floor, pool or moat, and run NetHack's water
 * handling there as liquid_flow() (dig.c) runs it for a hole that fills; whether it did.
 */
export async function setTerrain(x, y, kind) {
    const location = square('setTerrain', x, y);
    if (!Object.hasOwn(TERRAINS, kind)) throw new TypeError(`api.map.setTerrain: no terrain kind ${JSON.stringify(kind)}`);
    const typ = TERRAINS[kind];
    if (!CONVERTIBLE.has(location.typ) || location.typ === typ) return false;
    await set_levltyp(x, y, typ);
    location.flags = 0;
    location.horizontal = 0;
    recalc_block_point(x, y);
    gv.vision_full_recalc = 1;
    const monster = m_at(x, y);
    if (typ !== ROOM) {
        await liquid_flow(x, y, typ, null, null);
    } else if (u.ux === x && u.uy === y) {
        await pooleffects(0);
    } else if (monster) {
        await minliquid(monster);
    }
    await vision_recalc(NORMAL_VISION);
    await newsym(x, y);
    return true;
}

// ---- mirrors ----

/** The hero's level's mirrors: target square -> source square. */
export const reflections = new Map();
undoable('extensions/map', () => ({ reflections }));

/** C (show_glyph): the square whose content <x, y> shows, or -1. */
export const reflectionSource = (x, y) => reflections.get(squareOf(x, y)) ?? -1;

/** C (flush_screen): the i-th square that shows a reflection, or -1 past the last. */
export const reflectionTarget = (i) => (i < reflections.size ? [...reflections.keys()][i] : -1);

/** The level is left (after the level_leave listeners): its mirrors end. */
export function endReflections() { reflections.clear(); }

/** api.map.reflect(sx, sy, tx, ty): <tx, ty> shows <sx, sy>; whether the source holds anything. */
export async function reflect(sx, sy, tx, ty) {
    square('reflect', sx, sy), square('reflect', tx, ty);
    reflections.set(squareOf(tx, ty), squareOf(sx, sy));
    await show_glyph(tx, ty, svl.level.locations[tx][ty].glyph);   // patch 013 draws the reflection
    return (u.ux === sx && u.uy === sy) || !!m_at(sx, sy) || !!svl.level.objects[sx][sy];
}

/** api.map.unreflect(tx, ty): <tx, ty> shows itself again. */
export async function unreflect(tx, ty) {
    square('unreflect', tx, ty);
    reflections.delete(squareOf(tx, ty));
    await newsym(tx, ty);
    return true;
}

/** api.map for a module. */
export function mapApi() {
    return { getmap, canSee, isLit, reveal, setDescription: describe, setStructure, setTerrain, reflect, unreflect, permuteRectangles };
}
