// js/adapter/extensions/permute.js: api.map.permuteRectangles (phase2/extensions/API.md section 5,
// "Map Operations"). Equal-sized disjoint rectangles of the hero's level trade places, and
// everything in them goes along: terrain, rooms, doors, stairs, traps with their endpoints,
// objects, monsters, the hero, engravings, map descriptions, exclusion zones and ice-melt
// timers. Before the commit the move is animated from images of the screen. No turn passes
// and no gameplay random number is drawn.
//
// A rectangle that stays in place (order[i] = i + 1) takes no part. The moving ones trade places
// among themselves, so every square of a moving rectangle receives the contents of exactly
// one square of a moving rectangle: a move is a map from source squares to destinations.
//
// The refusals (API.md names them, no more): a structure that a moving rectangle would cut in
// two. A room or an arrival region must lie wholly inside one moving rectangle or wholly outside
// all of them; so must a trap and its launch or teleport endpoints, two conjoined pits, and a
// drawbridge and its wall. A long worm is refused whenever any part of it is in a moving
// rectangle (this host does not move a worm's segments, even a worm wholly inside one).
import * as T from '../../nh/types.js';
import { gd, gf, gn, gs, gt, svd, svl, svn, svr, sve, svu, u, xdir, ydir } from '../../nh/decl.js';
import { back_to_glyph, docrt, flush_screen, glyph_at, set_wall_state, show_glyph } from '../../nh/display.js';
import { cmap_to_glyph, glyph_is_cmap } from '../../nh/display.macros.js';
import { is_drawbridge_wall } from '../../nh/dbridge.js';
import { S } from '../../nh/defsym.h.js';
import { u_on_newpos } from '../../nh/dungeon.js';
import { engr_at } from '../../nh/engrave.js';
import { COLNO, MAXNROFROOMS, ROWNO } from '../../nh/global.h.js';
import { $G } from '../../nh/globals.js';
import { glyph_to_cmap } from '../../nh/glyphs.js';
import { fix_wall_spines } from '../../nh/mkmaze.js';
import { p2_door } from '../../nh/mklev.js';
import { DB, DRAWBRIDGE_DOWN, DRAWBRIDGE_UP, STONE } from '../../nh/rm.h.js';
import { MELT_ICE_AWAY, TIMER } from '../../nh/timeout.h.js';
import { ROLLING_BOULDER_TRAP, TELEP_TRAP } from '../../nh/trap.h.js';
import { is_pit } from '../../nh/trap.macros.js';
import { vision_recalc, vision_reset } from '../../nh/vision.js';
import { display_nhwindow, nh_delay_output } from '../../nh/winprocs.macros.js';
import { descriptionAt, moveDescriptions, paintedLandmarks } from './descriptions.js';
import { chain } from './records.js';

const OPEN_GROUND = new Set([S.stone, S.room, S.darkroom, S.corr, S.litcorr]);
/** Whether a glyph shows open ground: stone, room, dark room, corridor or lit corridor. */
const isOpenGround = (glyph) => glyph_is_cmap(glyph) && OPEN_GROUND.has(glyph_to_cmap(glyph));

// ---------- the arguments ----------

/** A TypeError naming api.map.permuteRectangles. */
const refuse = (why) => new TypeError(`api.map.permuteRectangles: ${why}`);
const isInteger = (v, low, high) => Number.isInteger(v) && v >= low && v <= high;

/** The rectangles, checked: exact keys, on the map, of one size, disjoint. */
function checkRectangles(rectangles) {
    if (!Array.isArray(rectangles) || !rectangles.length) throw refuse('rectangles must be a nonempty array');
    for (const [i, rectangle] of rectangles.entries()) {
        const keys = rectangle !== null && typeof rectangle === 'object' ? Object.keys(rectangle).sort().join() : '';
        if (keys !== 'height,width,x,y') throw refuse(`rectangle ${i + 1} must have exactly the keys x, y, width and height`);
        if (!isInteger(rectangle.width, 1, COLNO - 1) || !isInteger(rectangle.height, 1, ROWNO)
            || !isInteger(rectangle.x, 1, COLNO - rectangle.width) || !isInteger(rectangle.y, 0, ROWNO - rectangle.height)) {
            throw refuse(`rectangle ${i + 1} is not a rectangle on the map`);
        }
        if (rectangle.width !== rectangles[0].width || rectangle.height !== rectangles[0].height) throw refuse('the rectangles must be of one size');
        for (const other of rectangles.slice(0, i)) {
            if (rectangle.x < other.x + other.width && other.x < rectangle.x + rectangle.width && rectangle.y < other.y + other.height && other.y < rectangle.y + rectangle.height) {
                throw refuse(`rectangle ${i + 1} overlaps another`);
            }
        }
    }
}

/** The order, checked: a 1-based permutation of the rectangles. */
function checkOrder(order, count) {
    if (!Array.isArray(order) || order.length !== count
        || !order.every((n) => isInteger(n, 1, count)) || new Set(order).size !== count) {
        throw refuse('order must list 1 to the number of rectangles, each once');
    }
}

/** The options, checked: { frames(displacement) } for one axis's displacement per frame. */
function checkOptions(options) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) throw refuse('the options must be an object');
    const keys = Object.keys(options);
    if (keys.length > 1 || keys.some((key) => key !== 'animationStep' && key !== 'animationWeights')) {
        throw refuse('the options hold at most one of animationStep and animationWeights');
    }
    if ('animationWeights' in options) {
        const weights = options.animationWeights;
        if (!Array.isArray(weights) || !weights.length || weights.length > 80 || !weights.every((w) => isInteger(w, 1, 79))) {
            throw refuse('animationWeights must be 1 to 80 integers from 1 to 79');
        }
        return { weights };
    }
    const step = options.animationStep ?? 1;
    if (!isInteger(step, 1, 79)) throw refuse('animationStep must be an integer from 1 to 79');
    return { step };
}

/**
 * The displacement drawn after frame k (1-based) of a move by `d` squares along one axis:
 * with weights, the round-half-up of |d| * P_k / T; with a step, step * k squares, stopping at d.
 */
function drawnDisplacement(animation, displacement, frame) {
    if (animation.weights) {
        const total = animation.weights.reduce((sum, weight) => sum + weight, 0);
        const done = animation.weights.slice(0, frame).reduce((sum, weight) => sum + weight, 0);
        return Math.sign(displacement) * Math.floor((Math.abs(displacement) * done * 2 + total) / (2 * total));
    }
    return Math.sign(displacement) * Math.min(Math.abs(displacement), animation.step * frame);
}

/** How many frames a slide of these moves has (none when nothing moves). */
function frameCount(animation, moves) {
    const farthest = Math.max(0, ...moves.map((move) => Math.max(Math.abs(move.dx), Math.abs(move.dy))));
    if (!farthest) return 0;
    return animation.weights ? animation.weights.length : Math.ceil(farthest / animation.step);
}

// ---------- what moves ----------

/** The moving rectangles: { from, dx, dy, index }, in rectangle order. */
function movesOf(rectangles, order) {
    const moves = [];
    rectangles.forEach((from, i) => {
        const to = rectangles[order[i] - 1];
        if (to !== from) moves.push({ from, dx: to.x - from.x, dy: to.y - from.y, index: i });
    });
    return moves;
}

const inside = (rectangle, x, y) => x >= rectangle.x && x < rectangle.x + rectangle.width && y >= rectangle.y && y < rectangle.y + rectangle.height;
/** The move whose source rectangle holds <x, y>, or undefined. */
const moveAt = (moves, x, y) => moves.find((move) => inside(move.from, x, y));

/**
 * How region lx..hx, ly..hy stands to the moves: 'outside' all of them, the move it lies
 * wholly inside, or 'split'.
 */
function regionPlace(moves, lx, ly, hx, hy) {
    let place = 'outside';
    for (const move of moves) {
        const rectangle = move.from;
        if (hx < rectangle.x || lx >= rectangle.x + rectangle.width || hy < rectangle.y || ly >= rectangle.y + rectangle.height) continue;
        if (place !== 'outside' || lx < rectangle.x || hx >= rectangle.x + rectangle.width || ly < rectangle.y || hy >= rectangle.y + rectangle.height) return 'split';
        place = move;
    }
    return place;
}

/**
 * The level's exclusion zones after a permutation: each, in its place in the chain, as the runs
 * along each row of its squares where they now are, so a zone that straddles the rectangles
 * keeps exactly its squares. Every zone of the level takes this form, moved or not, as in the
 * reference (phase2/example/quendor.livesnap.json: after the Mirror Box slides, the groove's
 * zone and the guard bay's, outside the slots, are one zone per row).
 */
function zonesByRows(destination) {
    const runs = [...chain(sve.exclusion_zones, 'next')].flatMap((zone) => {
        const squares = [];
        for (let y = zone.ly; y <= zone.hy; y++) for (let x = zone.lx; x <= zone.hx; x++) squares.push(destination(x, y) ?? [x, y]);
        squares.sort(([ax, ay], [bx, by]) => ay - by || ax - bx);
        const zoneRuns = [];
        for (const [x, y] of squares) {
            const run = zoneRuns.at(-1);
            if (run?.ly === y && run.hx === x - 1) run.hx = x;
            else zoneRuns.push(Object.assign(new T.exclusion_zone(), { zonetype: zone.zonetype, lx: x, ly: y, hx: x, hy: y }));
        }
        return zoneRuns;
    });
    runs.forEach((zone, i) => { zone.next = runs[i + 1] ?? null; });
    sve.exclusion_zones = runs[0] ?? null;
}

/** The rooms and subrooms of the level (the subrooms follow the rooms in svr.rooms, decl.c). */
function allRooms() {
    return [...svr.rooms.slice(0, svn.nroom), ...svr.rooms.slice(MAXNROFROOMS + 1, MAXNROFROOMS + 1 + gn.nsubroom)];
}

/** The arrival regions of the level that are set: each a region and its exclusion area. */
function arrivalRegions() {
    return [svu.updest, svd.dndest].filter((area) => area.lx).flatMap((area) => [
        [area.lx, area.ly, area.hx, area.hy],
        ...(area.nlx ? [[area.nlx, area.nly, area.nhx, area.nhy]] : []),
    ]);
}

/** The level's traps, in its list order. */
const allTraps = () => [...chain(gf.ftrap, 'ntrap')];

/** The endpoints a trap carries: a rolling boulder's launch squares, a teleport trap's fixed destination. */
function trapEndpoints(trap) {
    if (trap.ttyp === ROLLING_BOULDER_TRAP) return [trap.launch, trap.vl.v_launch2];
    if (trap.ttyp === TELEP_TRAP && trap.launch.x > 0) return [trap.launch];
    return [];
}

/**
 * From a drawbridge's span toward its portcullis, by the direction (DB.NORTH ...) the span
 * records; a drawbridge wall, which records its own direction, is joined back the other way.
 */
const TOWARD_PORTCULLIS = { [DB.NORTH]: [0, -1], [DB.SOUTH]: [0, 1], [DB.EAST]: [1, 0], [DB.WEST]: [-1, 0] };

/** The square a drawbridge's span or wall is joined to, or null for any other square. */
function drawbridgePartner(x, y) {
    const location = svl.level.locations[x][y];
    if (location.typ === DRAWBRIDGE_UP || location.typ === DRAWBRIDGE_DOWN) {
        const [dx, dy] = TOWARD_PORTCULLIS[location.flags & DB.DIR];
        return [x + dx, y + dy];
    }
    const direction = is_drawbridge_wall(x, y);
    if (direction < 0) return null;
    const [dx, dy] = TOWARD_PORTCULLIS[direction];
    return [x - dx, y - dy];
}

/** The squares of the moving rectangles. */
function* movingSquares(moves) {
    for (const move of moves) {
        for (let y = move.from.y; y < move.from.y + move.from.height; y++) {
            for (let x = move.from.x; x < move.from.x + move.from.width; x++) yield [x, y, move];
        }
    }
}

/** Why the moves would split a structure ('split_room', ...), or null. */
function splitStructure(moves) {
    const sameMove = (x, y, move) => moveAt(moves, x, y) === move;
    if (allRooms().some((room) => regionPlace(moves, room.lx - 1, room.ly - 1, room.hx + 1, room.hy + 1) === 'split')) return 'split_room';
    if (arrivalRegions().some(([lx, ly, hx, hy]) => regionPlace(moves, lx, ly, hx, hy) === 'split')) return 'split_arrival';
    for (const [x, y] of movingSquares(moves)) {
        const monster = svl.level.monsters[x][y];
        if (monster?.wormno) return 'split_worm';
    }
    for (const trap of allTraps()) {
        const move = moveAt(moves, trap.tx, trap.ty);
        if (trapEndpoints(trap).some((endpoint) => moveAt(moves, endpoint.x, endpoint.y) !== move)) return 'split_trap';
    }
    for (const trap of allTraps()) {
        if (!is_pit(trap.ttyp) || !trap.vl.v_conjoined) continue;
        const move = moveAt(moves, trap.tx, trap.ty);
        for (let i = 0; i < 8; i++) {
            if (trap.vl.v_conjoined & (1 << i) && !sameMove(trap.tx + xdir[i], trap.ty + ydir[i], move)) return 'split_pit';
        }
    }
    for (const [x, y, move] of movingSquares(moves)) {
        const partner = drawbridgePartner(x, y);
        if (partner && !sameMove(...partner, move)) return 'split_drawbridge';
    }
    for (let y = 0; y < ROWNO; y++) {   // a drawbridge outside the moves with its partner inside one
        for (let x = 1; x < COLNO; x++) {
            if (moveAt(moves, x, y)) continue;
            const partner = drawbridgePartner(x, y);
            if (partner && moveAt(moves, ...partner)) return 'split_drawbridge';
        }
    }
    return null;
}

// ---------- the animation ----------

/**
 * The image of a moving rectangle that holds terrain other than stone, or null: per cell its
 * displayed glyph, its landmark (the square's description while the glyph shows the square's
 * own terrain) and whether the hero is there.
 */
async function imageOf(move) {
    const cells = [];
    let terrain = false;
    for (let y = move.from.y; y < move.from.y + move.from.height; y++) {
        for (let x = move.from.x; x < move.from.x + move.from.width; x++) {
            const glyph = glyph_at(x, y), background = await back_to_glyph(x, y);
            const ownTerrain = glyph === background
                || (background === cmap_to_glyph(S.room) && glyph === cmap_to_glyph(S.darkroom));
            const description = ownTerrain ? descriptionAt(x, y) : undefined;
            cells.push({
                dx: x - move.from.x, dy: y - move.from.y, glyph,
                landmark: description ? { symbol: description.symbol, character: description.character, colorIndex: description.colorIndex, painted: true } : null,
                hero: x === u.ux && y === u.uy,
            });
            if (svl.level.locations[x][y].typ !== STONE) terrain = true;
        }
    }
    if (!terrain) return null;
    return {
        move, cells,
        hasHero: cells.some((cell) => cell.hero),
        openGround: cells.every((cell) => isOpenGround(cell.glyph)),
    };
}

/** Paint one cell: its glyph at <x, y>, carrying its landmark (or none). */
async function paint(x, y, glyph, landmark) {
    paintedLandmarks.set(x + y * COLNO, landmark);
    try {
        await show_glyph(x, y, glyph);
    } finally {
        paintedLandmarks.clear();
    }
}

/** Paint an image with its top left corner at <x, y>: the cells `which` selects. */
async function paintImage(image, x, y, which = () => true) {
    for (const cell of image.cells) if (which(cell)) await paint(x + cell.dx, y + cell.dy, cell.glyph, cell.landmark);
}

/** The slide: one frame per step, as API.md "Drawing the frames" orders the painting. */
async function animate(images, animation, frames) {
    // what lands on each square of the images' footprints: the cell of the image moving there
    const landing = new Map();
    for (const image of images) {
        const { from, dx, dy } = image.move;
        for (const cell of image.cells) landing.set((from.x + cell.dx + dx) + (from.y + cell.dy + dy) * COLNO, cell);
    }
    const footprint = new Set();
    for (const image of images) for (const cell of image.cells) footprint.add((image.move.from.x + cell.dx) + (image.move.from.y + cell.dy) * COLNO);
    const stillOpen = images.filter((i) => i.openGround && !i.hasHero);
    const sliding = [...images.filter((i) => !stillOpen.includes(i) && !i.hasHero), ...images.filter((i) => i.hasHero)];
    // where each image was drawn last: at first every image where it starts; later the sliding
    // ones where the frame before drew them (the open-ground ones are repainted every frame)
    let previous = new Map(images.map((i) => [i, [i.move.from.x, i.move.from.y]]));
    for (let frame = 1; frame <= frames; frame++) {
        // 1. clear the images where they were drawn last
        for (const [image, [px, py]] of previous) {
            for (const cell of image.cells) {
                const x = px + cell.dx, y = py + cell.dy, square = x + y * COLNO;
                if (footprint.has(square)) {
                    const lands = landing.get(square);
                    if (lands && isOpenGround(lands.glyph)) await paint(x, y, lands.glyph, lands.landmark);
                    else await paint(x, y, cmap_to_glyph(S.stone), null);
                } else {
                    await show_glyph(x, y, svl.level.locations[x][y].glyph);
                }
            }
        }
        // 2. the open-ground images without the hero, where they start and where they end
        for (const image of stillOpen) {
            const { from, dx, dy } = image.move;
            await paintImage(image, from.x, from.y);
            await paintImage(image, from.x + dx, from.y + dy);
        }
        // 3. the others where they are now: open-ground cells first, then the rest; the hero's last
        const now = new Map(sliding.map((image) => {
            const { from, dx, dy } = image.move;
            return [image, [from.x + drawnDisplacement(animation, dx, frame), from.y + drawnDisplacement(animation, dy, frame)]];
        }));
        for (const pass of [(cell) => isOpenGround(cell.glyph), (cell) => !isOpenGround(cell.glyph)]) {
            for (const image of sliding) await paintImage(image, ...now.get(image), pass);
        }
        previous = now;
        await flush_screen(1);
        await nh_delay_output()();
    }
}

// ---------- the commit ----------

/** A melt-ice timer's square, as timeout.c packs it in a long: x << 16 | y. */
const unpackSquare = (packed) => [(packed >> 16) & 0xffff, packed & 0xffff];
const packSquare = (x, y) => (x << 16) | y;

/** Move everything in the moving rectangles to its destination. */
async function commit(moves) {
    const destination = (x, y) => {
        const move = moveAt(moves, x, y);
        return move ? [x + move.dx, y + move.dy] : null;
    };
    const squares = [...movingSquares(moves)];
    const locations = svl.level.locations, objects = svl.level.objects, monsters = svl.level.monsters;
    // the squares' contents, all read before any is written
    const taken = squares.map(([x, y]) => {
        const terrain = new T.rm();
        terrain.$copyFrom(locations[x][y]);
        return { terrain, objects: objects[x][y], monster: monsters[x][y], engraving: engr_at(x, y) };
    });
    let heroTo = null;
    squares.forEach(([x, y, move], i) => {
        const nx = x + move.dx, ny = y + move.dy, { terrain, objects: pile, monster, engraving } = taken[i];
        locations[nx][ny].$copyFrom(terrain);
        objects[nx][ny] = pile;
        for (let obj = pile; obj; obj = obj.nexthere) obj.ox = nx, obj.oy = ny;
        monsters[nx][ny] = monster;
        if (monster && monster.mx === x && monster.my === y) monster.mx = nx, monster.my = ny;
        if (engraving) engraving.engr_x = nx, engraving.engr_y = ny;
        if (x === u.ux && y === u.uy) heroTo = [nx, ny];
    });
    for (let obj = svl.level.buriedobjlist; obj; obj = obj.nobj) {
        const to = destination(obj.ox, obj.oy);
        if (to) [obj.ox, obj.oy] = to;
    }
    for (const trap of allTraps()) {
        const move = moveAt(moves, trap.tx, trap.ty);
        if (!move) continue;
        trap.tx += move.dx, trap.ty += move.dy;
        for (const endpoint of trapEndpoints(trap)) endpoint.x += move.dx, endpoint.y += move.dy;
    }
    for (let stairway = gs.stairs; stairway; stairway = stairway.next) {
        const to = destination(stairway.sx, stairway.sy);
        if (to) [stairway.sx, stairway.sy] = to;
    }
    for (const room of allRooms()) {
        const move = regionPlace(moves, room.lx - 1, room.ly - 1, room.hx + 1, room.hy + 1);
        if (move !== 'outside') room.lx += move.dx, room.hx += move.dx, room.ly += move.dy, room.hy += move.dy;
    }
    for (let i = 0; i < gd.doorindex; i++) {
        const door = p2_door(i), to = destination(door.x, door.y);
        if (to) [door.x, door.y] = to;
    }
    for (const area of [svu.updest, svd.dndest]) {
        if (!area.lx) continue;
        const move = regionPlace(moves, area.lx, area.ly, area.hx, area.hy);
        if (move !== 'outside') area.lx += move.dx, area.hx += move.dx, area.ly += move.dy, area.hy += move.dy;
        const exclusion = area.nlx ? regionPlace(moves, area.nlx, area.nly, area.nhx, area.nhy) : 'outside';
        if (exclusion !== 'outside') area.nlx += exclusion.dx, area.nhx += exclusion.dx, area.nly += exclusion.dy, area.nhy += exclusion.dy;
    }
    zonesByRows(destination);
    for (const timer of chain(gt.timer_base, 'next')) {
        if (timer.kind !== TIMER.LEVEL || timer.func_index !== MELT_ICE_AWAY) continue;
        const to = destination(...unpackSquare(timer.arg.a_long));
        if (to) timer.arg.a_long = packSquare(...to);
    }
    moveDescriptions(destination);
    if (heroTo) {
        await u_on_newpos(...heroTo);
        // the hero's previous position too, as sp_lev.c's flip_level() leaves it for a moved hero
        u.ux0 = u.ux, u.uy0 = u.uy;
    }
}

/**
 * api.map.permuteRectangles(rectangles, order, options): { ok: true }, or { ok: false, reason }
 * with nothing changed when the moves would split a structure; a TypeError for bad arguments.
 */
export async function permuteRectangles(rectangles, order, options = {}) {
    checkRectangles(rectangles);
    checkOrder(order, rectangles.length);
    const animation = checkOptions(options);
    const moves = movesOf(rectangles, order);
    const reason = splitStructure(moves);
    if (reason) return { ok: false, reason };
    const images = [];
    for (const move of moves) {
        const image = await imageOf(move);
        if (image) images.push(image);
    }
    const frames = frameCount(animation, images.map((i) => i.move));
    if (images.length && frames) {
        await display_nhwindow()($G.WIN_MESSAGE, 0);   // settle the message window first
        await animate(images, animation, frames);
    }
    await vision_recalc(2);   // the hero sees nothing while the map moves
    await commit(moves);
    await fix_wall_spines(1, 0, COLNO - 1, ROWNO - 1);
    set_wall_state();
    vision_reset();
    await docrt();
    return { ok: true };
}
