// js/adapter/livesnap/fields/presentation.js: the presentation part's option records
// (phase2/state/FIELDS.md "PresentationDocument"): DisplayOptionsPresentation and
// MapWindowPresentation, from the options that decide how screens are drawn (iflags, the
// symbol sets, the status conditions). The tables read the engine's globals (engine-globals.js).
//
// The import starts from the record's own nethackrc, so the options it sets are already in
// place: the tables write back what play can change, a compound option only when it differs from
// the launch's, by the steps the O command takes for it (changedInPlay() below). The SYMBOLS
// overrides come only from the configuration file, so they must be what that nethackrc gave
// (launchOnly() below), or the import refuses the record.
import { jsonEqual } from '../equal.js';
import { Ptr, cstrToText } from '../../../crt/mem.js';
import { all_options_statushilites, check_gold_symbol, clear_status_hilites, condtests, parse_status_hl1 } from '../../../nh/botl.js';
import { add_menu_coloring_parsed, free_menu_coloring } from '../../../nh/coloratt.js';
import { NO_COLOR } from '../../../nh/color.h.js';
import { Is_rogue_level } from '../../../nh/dungeon.macros.js';
import { read_sym_file } from '../../../nh/files.js';
import { FALSE, TRUE } from '../../../nh/global.h.js';
import { apply_customizations, empty_glyphname_hash_indices, glyphname_hash_indices_loaded, populate_glyphname_hash_indices } from '../../../nh/glyphs.js';
import { SYM_OFF_X } from '../../../nh/hack.h.js';
import { PRIMARYSET, ROGUESET, SYM, do_custom_colors, do_custom_symbols } from '../../../nh/sym.h.js';
import { strbuf_empty, strbuf_init } from '../../../nh/strutil.js';
import { assign_graphics, clear_symsetentry, get_othersym, init_primary_symbols, init_rogue_symbols, loadsyms, switch_symbols } from '../../../nh/symbols.js';
import * as $T from '../../../nh/types.js';
import { preference_update } from '../../../nh/winprocs.macros.js';
import { dupstr } from '../../../nh/alloc.js';
import { cText } from '../context.js';
import { bool, custom, named } from './convert.js';

/** `text` as a C string pointer. */
const cString = (text) => new Ptr(cText(text), 0);

/** The screen attributes an option can name (wintype.h ATR_*), by their wire names. */
const ATTRIBUTES = { none: 0, bold: 1, dim: 2, italic: 3, underline: 4, blink: 5, inverse: 7 };

/** The colors an option can name (color.h CLR_*, NO_COLOR), by their wire names. */
const COLORS = {
    black: 0, red: 1, green: 2, brown: 3, blue: 4, magenta: 5, cyan: 6, gray: 7, 'no color': NO_COLOR,
    orange: 9, 'light green': 10, yellow: 11, 'light blue': 12, 'light magenta': 13, 'light cyan': 14, white: 15,
};

/** A symbol set's name (symbols.c's symset[which].name), null when none is loaded. */
const symbolSet = (which) => ({ gs }) => (gs.symset[which].name ? cstrToText(gs.symset[which].name) : null);

/**
 * symbols.c do_symset()'s steps once the O menu has a set (`name`; null: "Default Symbols"): the
 * set's symbols read over the defaults, and shown unless the other set is the one in use; then
 * doset()'s check of the gold symbol (options.c reset_needed_visuals(); the import's docrt()
 * redraws the map).
 */
async function chooseSymbolSet({ gs, u }, which, name) {
    clear_symsetentry(which, TRUE);
    if (name !== null) gs.symset[which].name = await dupstr(cString(name));
    if (which === ROGUESET) init_rogue_symbols();
    else init_primary_symbols();
    if (name !== null) {
        if (!glyphname_hash_indices_loaded()) await populate_glyphname_hash_indices();
        const read = await read_sym_file(which);
        if (glyphname_hash_indices_loaded()) empty_glyphname_hash_indices();
        if (!read) throw new RangeError(`livesnap: the symbol set ${name} is not in the symbols file`);
        await switch_symbols(TRUE);
    }
    if ((Is_rogue_level(u.uz) ? ROGUESET : PRIMARYSET) === which) assign_graphics(which);
    await apply_customizations(which, do_custom_symbols | do_custom_colors);
    await preference_update()(cString('symset'));
    check_gold_symbol();
}

/** The boulder option's symbol (options.c optfn_boulder, in both tables' overrides); 96 (`) when unset. */
const BOULDER = SYM.BOULDER + SYM_OFF_X;
const boulderOf = ({ go }) => go.ov_primary_syms[BOULDER] || 96;

/**
 * optfn_boulder() in play: the override in both tables, shown from the set in use. 96 is the
 * record's "unset" too, which the override's 0 gives back (the option's '^@').
 */
function chooseBoulder({ go, gs, u }, codePoint) {
    go.ov_primary_syms[BOULDER] = go.ov_rogue_syms[BOULDER] = codePoint === 96 ? 0 : codePoint;
    const shown = get_othersym(SYM.BOULDER, Is_rogue_level(u.uz) ? ROGUESET : PRIMARYSET);
    if (shown) gs.showsyms[BOULDER] = shown;
    check_gold_symbol();
}

/**
 * The SYMBOLS option name of each override slot: the first of symbols.c's loadsyms[] (the names
 * SYMBOLS= parses) whose idx is that slot (update_ov_primary_symset() writes ov_primary_syms[idx]).
 */
function symbolName(slot) {
    const entry = Array.from(loadsyms).find((symbol) => symbol.range !== SYM.CONTROL && symbol.range !== SYM.INVALID && symbol.idx === slot);
    return cstrToText(entry.name);
}

/** The SYMBOLS overrides (go.ov_*_syms) in slot order, but the boulder option's (boulderCodePoint). */
const overrides = (table) => (globals) => Array.from(globals.go[table]).flatMap((codePoint, slot) =>
    (codePoint && !(slot === BOULDER && codePoint === boulderOf(globals)) ? [{ symbol: symbolName(slot), codePoint }] : []));

/**
 * statusHighlightRules: the hilite_status rules as #saveoptions writes them (botl.c
 * all_options_statushilites(): each field's rules in the order they were added, then the condition
 * rules coalesced by their color and attributes), which is FIELDS.md's canonical order. Not a table
 * field, for the transpiled C is async: the export writes it beside DISPLAY_OPTIONS, the import
 * checks it there (the import starts from the record's nethackrc and does not set the rules yet).
 */
export async function statusHighlightRules() {
    const sbuf = new $T.strbuf();
    strbuf_init(sbuf);
    await all_options_statushilites(sbuf);
    const lines = sbuf.str ? cstrToText(sbuf.str).split('\n') : [];
    strbuf_empty(sbuf);
    return lines.filter((line) => line !== '').map((line) => line.replace(/^OPTIONS=hilite_status: /, ''));
}

/** The status conditions shown when active (botl.c condtests[], enabled), in condtests order. */
const shownConditions = () => Array.from(condtests).filter((test) => test.enabled).map((test) => cstrToText(test.useroption));

/** botl.c cond_menu()'s result: the chosen conditions enabled, its choices the same. */
function chooseConditions(globals, keys) {
    for (const test of condtests) test.enabled = test.choice = keys.includes(cstrToText(test.useroption)) ? TRUE : FALSE;
}

/** MENUCOLOR rules in declaration order (coloratt.c prepends each to gm.menu_colorings). */
function menuColorRules({ gm }) {
    const rules = [];
    for (let rule = gm.menu_colorings; rule; rule = rule.next) {
        const color = Object.keys(COLORS).find((name) => COLORS[name] === rule.color);
        const attribute = Object.keys(ATTRIBUTES).find((name) => ATTRIBUTES[name] === rule.attr);
        rules.unshift({ pattern: cstrToText(rule.origstr), colorSpec: rule.attr ? `${color}&${attribute}` : color });
    }
    return rules;
}

/**
 * MENUCOLOR rules as the O menu leaves them, each compiled by coloratt.c (which prepends, so the
 * record's declaration order is kept).
 */
async function chooseMenuColors(globals, rules) {
    free_menu_coloring();
    for (const { pattern, colorSpec } of rules) {
        const [color, attribute = 'none'] = colorSpec.split('&');
        if (!await add_menu_coloring_parsed(cString(pattern), COLORS[color], ATTRIBUTES[attribute])) throw new RangeError(`livesnap: the menu color pattern ${pattern} does not compile`);
    }
}

/**
 * A compound option play can change: the import applies the record's value as the O command
 * does (`apply`), when it differs from what the record's nethackrc gave, which the engine holds
 * when the import reads it.
 */
const changedInPlay = (read, apply) => custom(read, async (globals, wire) => {
    if (!jsonEqual(read(globals), wire)) await apply(globals, wire);
});

/** A field only the configuration file sets: it must be what the record's nethackrc gave. */
const launchOnly = (read) => custom(read, (globals, wire) => {
    if (!jsonEqual(read(globals), wire)) throw new RangeError(`livesnap: ${JSON.stringify(wire)} differs from the launch options, which alone set it`);
});

/**
 * statusHighlightRules (not a table field: see statusHighlightRules() above), when they differ
 * from the launch's: the rules cleared and each parsed as the hilite_status option parses it.
 */
export async function setStatusHighlightRules(rules) {
    if (jsonEqual(await statusHighlightRules(), rules)) return;
    clear_status_hilites();
    for (const rule of rules) if (!await parse_status_hl1(cString(rule), FALSE)) throw new RangeError(`livesnap: the status highlight rule ${rule} does not parse`);
}

export const DISPLAY_OPTIONS = {
    useColor: bool('iflags.wc_color'),
    useInverse: bool('iflags.wc_inverse'),
    customColors: bool('iflags.customcolors'),
    customSymbols: bool('iflags.customsymbols'),
    primarySymbolSet: changedInPlay(symbolSet(PRIMARYSET), (globals, name) => chooseSymbolSet(globals, PRIMARYSET, name)),
    rogueSymbolSet: changedInPlay(symbolSet(ROGUESET), (globals, name) => chooseSymbolSet(globals, ROGUESET, name)),
    boulderCodePoint: changedInPlay(boulderOf, chooseBoulder),
    primarySymbolOverrides: launchOnly(overrides('ov_primary_syms')),
    rogueSymbolOverrides: launchOnly(overrides('ov_rogue_syms')),
    warningCodePoints: custom(({ gw }) => Array.from(gw.warnsyms), ({ gw }, wire) => gw.warnsyms.set(wire)),
    // glyph customizations that differ from their set's own (dat/symbols): none yet
    primaryCustomGlyphOverrides: launchOnly(() => []),
    rogueCustomGlyphOverrides: launchOnly(() => []),
    hitPointBar: bool('iflags.wc2_hitpointbar'),
    // in play, the option sets the count, then tty makes a new status window (wintty.c tty_preference_update())
    statusLines: changedInPlay(named({ two: 2, three: 3 }, 'iflags.wc2_statuslines').read, async ({ iflags }, lines) => {
        iflags.wc2_statuslines = lines === 'three' ? 3 : 2;
        await preference_update()(cString('statuslines'));
    }),
    statusHighlightTurns: 'iflags.hilite_delta',
    // statusHighlightRules: statusHighlightRules() above
    statusConditions: changedInPlay(shownConditions, chooseConditions),
    statusConditionSort: named({ alphabetical: 0, ranking: 1 }, 'gc.condmenu_sortorder'),
    // tty draws no persistent inventory here (TTY_PERM_INVENT is off on Unix): setting the option in
    // play only sets the flag and, from none, the mode, which the next field sets
    persistentInventory: bool('iflags.perm_invent'),
    // iflags.perminv_mode (wintype.h InvOpt*)
    persistentInventoryMode: named({
        none: 0, 'all except gold': 1, 'full including gold': 2, 'all except gold with unused letters': 5,
        'full including gold with unused letters': 6, 'items in use': 8,
    }, 'iflags.perminv_mode'),
    menuHeadingColor: named(COLORS, 'iflags.menu_headings.color'),
    menuHeadingAttribute: named(ATTRIBUTES, 'iflags.menu_headings.attr'),
    menuObjectSymbols: named({
        none: 0, headers: 1, entries: 2, 'headers and entries': 3, 'entries without headers': 4, 'headers or entries': 5,
    }, 'iflags.menuobjsyms'),
    menuOverlay: bool('iflags.menu_overlay'),
    useMenuColor: bool('iflags.use_menu_color'),
    menuColorRules: changedInPlay(menuColorRules, chooseMenuColors),
    topScoresWindow: bool('iflags.toptenwin'),
};

export const MAP_WINDOW = {
    highlightPets: bool('iflags.wc_hilite_pet'),
    highlightObjectPiles: bool('iflags.hilite_pile'),
    useLocationMenus: bool('iflags.getloc_usemenu'),
    // flag.h GPCOORDS_*
    coordinateDisplay: named({ none: 'n'.charCodeAt(0), map: 'm'.charCodeAt(0), compass: 'c'.charCodeAt(0), 'full compass': 'f'.charCodeAt(0), screen: 's'.charCodeAt(0) }, 'iflags.getpos_coords'),
    locationFilter: named({ none: 0, view: 1, area: 2 }, 'iflags.getloc_filter'),
    skipSimilarTerrain: bool('iflags.getloc_moveskip'),
    petHighlightAttribute: named(ATTRIBUTES, 'iflags.wc2_petattr'),
};
