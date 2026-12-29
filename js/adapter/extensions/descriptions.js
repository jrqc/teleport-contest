// js/adapter/extensions/descriptions.js: the descriptions a module gives map squares
// (phase2/extensions/API.md section 4, api.des.map_description; phase2/state/FIELDS.md,
// ai.mazesofmenace.phase2.map-descriptions.v1).
//
// A description belongs to one level and one square, in absolute map coordinates, and leaves
// the terrain as it is. NetHack asks for the descriptions of the hero's level (patch 010):
// show_glyph draws a described square with its glyph and color while the square shows its own
// background, and farlook (lookat) gives its text in place of the map symbol's explanation.
// The descriptions are registered with the engine's statics, so the undo history rolls them
// back with the rest of the game. None of it draws a random number.
// state outside the engine that undo captures and restores (js/crt/statics.js)
import { statics as undoable } from '../../crt/statics.js';
import { CLR, NO_COLOR } from '../../nh/color.h.js';
import { S } from '../../nh/defsym.h.js';
import { u } from '../../nh/decl.js';
import { ledger_no } from '../../nh/dungeon.js';
import { COLNO, ROWNO } from '../../nh/global.h.js';
import { MAXPCHARS } from '../../nh/sym.h.js';

/**
 * Level (its ledger number) -> Map(square -> description). A square is x + y * COLNO. A
 * description is { text, glyph?, color? } as the module gave it (what a save keeps), with
 * what NetHack draws: `symbol` (S_*) or `character`, and `colorIndex` (CLR_*), each -1 or 0
 * when the module gave none.
 */
export const levelDescriptions = new Map();
undoable('extensions/descriptions', () => ({ levelDescriptions }));

/** A new game: no square is described. */
export function resetDescriptions() { levelDescriptions.clear(); }

/** The color names of NetHack's color options (coloratt.c colornames, with its aliases). */
const COLORS = new Map([
    ['black', CLR.BLACK], ['red', CLR.RED], ['green', CLR.GREEN], ['brown', CLR.BROWN],
    ['blue', CLR.BLUE], ['magenta', CLR.MAGENTA], ['cyan', CLR.CYAN], ['gray', CLR.GRAY],
    ['orange', CLR.ORANGE], ['light green', CLR.BRIGHT_GREEN], ['yellow', CLR.YELLOW],
    ['light blue', CLR.BRIGHT_BLUE], ['light magenta', CLR.BRIGHT_MAGENTA],
    ['light cyan', CLR.BRIGHT_CYAN], ['white', CLR.WHITE], ['no color', NO_COLOR],
    ['transparent', NO_COLOR], ['purple', CLR.MAGENTA], ['light purple', CLR.BRIGHT_MAGENTA],
    ['bright purple', CLR.BRIGHT_MAGENTA], ['grey', CLR.GRAY], ['bright red', CLR.ORANGE],
    ['bright green', CLR.BRIGHT_GREEN], ['bright blue', CLR.BRIGHT_BLUE],
    ['bright magenta', CLR.BRIGHT_MAGENTA], ['bright cyan', CLR.BRIGHT_CYAN],
]);

/** The CLR_* of a color name of NetHack's color options, or undefined. */
export const colorIndex = (name) => COLORS.get(name);

/** The map symbol (S_*) a glyph name such as "S_tree" names, in defsyms order, or -1. */
function mapSymbol(name) {
    const symbol = /^S_[a-z0-9_]+$/.test(name) ? S[name.slice(2)] : undefined;
    return symbol !== undefined && symbol < MAXPCHARS ? symbol : -1;
}

/** Why `text` cannot be a description's text, or null. */
function badText(text) {
    if (text.length < 1 || text.length > 160) return 'its text must have 1 to 160 characters';
    if (/[\0\r\n]/.test(text)) return 'its text may not hold NUL or a line break';
    return null;
}

/** The descriptions of the hero's level, made when `create` is true, or undefined. */
function heroLevel(create = false) {
    const level = ledger_no(u.uz);
    if (create && !levelDescriptions.has(level)) levelDescriptions.set(level, new Map());
    return levelDescriptions.get(level);
}

/**
 * A description of absolute <x, y> from what a module gave ({ text, glyph?, color? }, each
 * undefined when not given), or why it is refused (a string starting with `where`).
 */
function makeDescription(where, x, y, { text, glyph, color }) {
    if (x < 1 || x >= COLNO || y < 0 || y >= ROWNO) return `${where}: the square is off the map`;
    const textRefusal = typeof text === 'string' ? badText(text) : 'its text must be a string';
    if (textRefusal) return `${where}: ${textRefusal}`;
    const description = { text, symbol: -1, character: 0, colorIndex: -1 };
    if (glyph !== undefined) {
        description.glyph = glyph;
        if (typeof glyph === 'string' && /^[!-~]$/.test(glyph)) description.character = glyph.charCodeAt(0);
        else if (typeof glyph !== 'string' || (description.symbol = mapSymbol(glyph)) < 0) {
            return `${where}: its glyph must be one printable character other than space, or a map symbol name such as S_tree`;
        }
    }
    if (color !== undefined) {
        description.color = color;
        description.colorIndex = colorIndex(color) ?? -1;
        if (description.colorIndex < 0) return `${where}: its color must be a color name of NetHack's color options`;
    }
    return description;
}

/**
 * des.map_description at absolute <x, y> of the level being built (the hero's): keep it, or
 * answer why it is refused. `glyph` and `color` are undefined when not given.
 */
export function describeSquare(x, y, fields) {
    const where = `map_description at (${x}, ${y})`;
    const description = makeDescription(where, x, y, fields);
    if (typeof description === 'string') return description;
    const squares = heroLevel(true);
    if (squares.has(x + y * COLNO)) return `${where}: the square already has a description`;
    squares.set(x + y * COLNO, description);
    return null;
}

/**
 * A level's descriptions as a Livesnap record gives them (js/adapter/livesnap/fields/modules.js):
 * [x, y, { text, glyph?, color? }] each, checked as a module's are. A RangeError for a bad one.
 */
export function restoreDescriptions(level, entries) {
    const squares = new Map();
    for (const [x, y, fields] of entries) {
        const description = makeDescription(`a saved description at (${x}, ${y})`, x, y, fields);
        if (typeof description === 'string') throw new RangeError(description);
        squares.set(x + y * COLNO, description);
    }
    levelDescriptions.set(level, squares);
}

/**
 * api.map.setDescription's change of the hero's level: set or replace the description of
 * <x, y>, or clear it when `text` is null. Whether anything changed; a TypeError for bad fields.
 */
export function setDescription(x, y, { text, glyph, color }) {
    const where = `api.map.setDescription(${x}, ${y})`;
    const square = x + y * COLNO;
    if (text === null) {
        if (glyph !== undefined || color !== undefined) throw new TypeError(`${where}: clearing takes no color or glyph`);
        return heroLevel()?.delete(square) ?? false;
    }
    const description = makeDescription(where, x, y, { text, glyph, color });
    if (typeof description === 'string') throw new TypeError(description);
    const squares = heroLevel(true);
    if (JSON.stringify(squares.get(square)) === JSON.stringify(description)) return false;
    squares.set(square, description);
    return true;
}

/**
 * While a frame of api.map.permuteRectangles is painted (permute.js): square -> the landmark
 * the cell painted there carries, or null for none. A painted landmark is drawn whatever the
 * glyph (patch 010: p2_described answers 2), since it belongs to the square the cell came from.
 */
export const paintedLandmarks = new Map();

/** The description of <x, y> on the hero's level (or painted there), or undefined. */
export function descriptionAt(x, y) {
    const square = x + y * COLNO;
    if (paintedLandmarks.has(square)) return paintedLandmarks.get(square) ?? undefined;
    return levelDescriptions.size ? heroLevel()?.get(square) : undefined;
}

/**
 * api.map.permuteRectangles' commit: each description of the hero's level whose square moves
 * goes with it. `destination(x, y)` is the square's new [x, y], or null where it stays.
 */
export function moveDescriptions(destination) {
    const squares = heroLevel();
    if (!squares) return;
    const kept = [...squares].map(([square, description]) => {
        const to = destination(square % COLNO, Math.floor(square / COLNO));
        return [to ? to[0] + to[1] * COLNO : square, description];
    });
    squares.clear();
    for (const [square, description] of kept) squares.set(square, description);
}
