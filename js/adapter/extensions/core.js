// js/adapter/extensions/core.js: the core operations of a module's api (phase2/extensions/
// API.md section 5, "Core & Inventory Operations"). Each is NetHack's own function where the
// API names one; the queries read NetHack's records and change nothing.
import { charArrayText, cstrFromText, cstrToText } from '../../crt/mem.js';
import { ACURR } from '../../nh/attrib.macros.js';
import { A } from '../../nh/attrib.h.js';
import { flags, gi, gu, svd, svl, u } from '../../nh/decl.js';
import { canspotmon } from '../../nh/display.macros.js';
import { In_endgame, In_sokoban, Is_sanctum, Is_wiz1_level, Is_wiz2_level, Is_wiz3_level } from '../../nh/dungeon.macros.js';
import { DEADMONSTER } from '../../nh/monst.macros.js';
import { OBJ } from '../../nh/obj.h.js';
import { yn_function } from '../../nh/cmd.js';
import { pline } from '../../nh/pline.js';
import { m_at } from '../../nh/rm.macros.js';
import { rn2_on_display_rng } from '../../nh/rnd.js';
import { create_nhwindow, destroy_nhwindow, display_nhwindow, putstr } from '../../nh/winprocs.macros.js';
import { NHW } from '../../nh/wintype.h.js';
import { Blind, Hallucination } from '../../nh/youprop.macros.js';
import { heroLevelId } from './levels.js';
import { chain, liveMonsters, onMap } from './records.js';
import { monsterView, objectView } from './views.js';

/** Whether object `oid` is in the chain from `first`, or inside a container there at any depth. */
function holds(first, oid) {
    for (const obj of chain(first)) if (obj.o_id === oid || (obj.cobj && holds(obj.cobj, oid))) return true;
    return false;
}

/**
 * In_W_tower(u.ux, u.uy, &u.uz) (dungeon.c): inside the Wizard's Tower. The generated function
 * is async only for its impossible() on a tower without bounds; api.hero is synchronous.
 */
function inWizardTower() {
    if (!(Is_wiz1_level(u.uz) || Is_wiz2_level(u.uz) || Is_wiz3_level(u.uz)) || !svd.dndest.nlx) return false;
    return u.ux >= svd.dndest.nlx && u.ux <= svd.dndest.nhx && u.uy >= svd.dndest.nly && u.uy <= svd.dndest.nhy;
}

/** The special part of the dungeon the hero stands in, by NetHack's tests in API.md's order. */
function zone() {
    if (In_endgame(u.uz)) return 'endgame';
    if (Is_sanctum(u.uz)) return 'sanctum';
    if (inWizardTower()) return 'wizard_tower';
    if (In_sokoban(u.uz) && heroLevelId() === null) return 'sokoban';   // a branch in Sokoban's place is its own
    return null;
}

/** api.hero(oid?): the hero, and with an object id whether the hero carries it. */
export function hero(oid = null) {
    const view = {
        x: u.ux, y: u.uy,
        blind: !!Blind(), hallucinating: !!Hallucination(),
        dex: ACURR(A.DEX), cha: ACURR(A.CHA),
        female: !!flags.female,
        role: cstrToText(gu.urole.name.m),
        inventory: [...chain(gi.invent)].map((obj) => ({ ...objectView(obj), lit: !!obj.lamplit })),
        amulet: !!u.uhave.amulet,
        dungeon: charArrayText(svd.dungeons[u.uz.dnum].dname),
        level: heroLevelId(),
        place: `dungeon:${u.uz.dnum}:${u.uz.dlevel}`,
        zone: zone(),
    };
    if (oid !== null) view.carries = Number.isInteger(oid) && holds(gi.invent, oid);
    return view;
}

/** api.monsters(): the living monsters of the level the hero can spot, in fmon order. */
export function monsters() {
    return [...liveMonsters()].filter((monster) => canspotmon(monster)).map(monsterView);
}

/** api.monsterAt(x, y): the live monster at <x, y>, or null. */
export function monsterAt(x, y) {
    const monster = onMap(x, y) ? m_at(x, y) : null;
    return monster && !DEADMONSTER(monster) ? monsterView(monster) : null;
}

/** api.objects_at(x, y): the floor objects at <x, y>, oldest placed first (fobj is newest first). */
export function objectsAt(x, y) {
    if (!onMap(x, y)) return [];
    return [...chain(svl.level.objlist)].filter((obj) => obj.where === OBJ.FLOOR && obj.ox === x && obj.oy === y)
        .reverse().map(objectView);
}

/** api.displayRn2(n): rn2(n) from the display PRNG. */
export function displayRn2(n) {
    if (!Number.isInteger(n) || n < 1 || n > 0x7fffffff) throw new TypeError(`api.displayRn2(${n}): n must be an integer from 1 to 2147483647`);
    return rn2_on_display_rng(n);
}

/** api.pline(text): one message, pline("%s", text). */
export async function message(text) {
    await pline(cstrFromText('%s'), cstrFromText(String(text)));
}

/** api.yn(question): yn_function(question, "yn", 'n', FALSE), as "y" or "n". */
export async function yn(question) {
    const answer = await yn_function(cstrFromText(String(question)), cstrFromText('yn'), 'n'.charCodeAt(0), 0);
    return answer === 'y'.charCodeAt(0) ? 'y' : 'n';
}

/** The longest line of a passage, and the most text api.passage takes. */
const PASSAGE_WIDTH = 76, PASSAGE_LIMIT = 65536;
const PASSAGE_TEXT = /^[\x20-\x7e\n]*$/;

/**
 * The lines of a passage: one trailing newline dropped, split at newlines, and each line longer
 * than PASSAGE_WIDTH broken at its last space within the first PASSAGE_WIDTH + 1 characters (the
 * space dropped), or else at PASSAGE_WIDTH, again and again.
 */
export function passageLines(text) {
    const lines = [];
    for (let rest of text.replace(/\n$/, '').split('\n')) {
        while (rest.length > PASSAGE_WIDTH) {
            const space = rest.lastIndexOf(' ', PASSAGE_WIDTH);
            const end = space < 0 ? PASSAGE_WIDTH : space;
            lines.push(rest.slice(0, end));
            rest = rest.slice(space < 0 ? end : end + 1);
        }
        lines.push(rest);
    }
    return lines;
}

/**
 * api.passage(text): a text window as read_tribute() (files.c) shows a novel's passage, then
 * gone; unlike read_tribute(), nothing goes into the message history.
 */
export async function passage(text) {
    if (typeof text !== 'string' || text.length > PASSAGE_LIMIT || !PASSAGE_TEXT.test(text)) {
        throw new TypeError(`api.passage: text is printable ASCII and newlines, at most ${PASSAGE_LIMIT} bytes`);
    }
    const window = await create_nhwindow()(NHW.MENU);
    for (const line of passageLines(text)) await putstr()(window, 0, cstrFromText(line));
    await display_nhwindow()(window, 0);
    await destroy_nhwindow()(window);
}
