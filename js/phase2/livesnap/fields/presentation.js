// js/phase2/livesnap/fields/presentation.js: the presentation part's option records
// (phase2/state/FIELDS.md "PresentationDocument"): DisplayOptionsPresentation and
// MapWindowPresentation, from the options that decide how screens are drawn (iflags, the
// symbol sets, the status conditions). The tables read the engine's homes (homes.js).
//
// The import starts from the record's own nethackrc, so the options it sets are already in
// place: the tables write back what play can change. The parts of the record not read yet
// (named in launchOnly() below) must be what that nethackrc gave, or the import refuses it.
import { isDeepStrictEqual } from 'node:util';
import { cstrToText } from '../../../crt/mem.js';
import { condtests } from '../../../nh/botl.js';
import { NO_COLOR } from '../../../nh/color.h.js';
import { SYM_OFF_X } from '../../../nh/hack.h.js';
import { PRIMARYSET, ROGUESET, SYM } from '../../../nh/sym.h.js';
import { loadsyms } from '../../../nh/symbols.js';
import { bool, custom, named } from './convert.js';

/** The screen attributes an option can name (wintype.h ATR_*), by their wire names. */
const ATTRIBUTES = { none: 0, bold: 1, dim: 2, italic: 3, underline: 4, blink: 5, inverse: 7 };

/** The colors an option can name (color.h CLR_*, NO_COLOR), by their wire names. */
const COLORS = {
    black: 0, red: 1, green: 2, brown: 3, blue: 4, magenta: 5, cyan: 6, gray: 7, 'no color': NO_COLOR,
    orange: 9, 'light green': 10, yellow: 11, 'light blue': 12, 'light magenta': 13, 'light cyan': 14, white: 15,
};

/** A symbol set's name (symbols.c's symset[which].name), null when none is loaded. */
const symbolSet = (which) => ({ gs }) => (gs.symset[which].name ? cstrToText(gs.symset[which].name) : null);

/** The boulder option's symbol (options.c optfn_boulder, in both tables' overrides); 96 (`) when unset. */
const BOULDER = SYM.BOULDER + SYM_OFF_X;
const boulderOf = ({ go }) => go.ov_primary_syms[BOULDER] || 96;

/**
 * The SYMBOLS option name of each override slot: the first of symbols.c's loadsyms[] (the names
 * SYMBOLS= parses) whose idx is that slot (update_ov_primary_symset() writes ov_primary_syms[idx]).
 */
function symbolName(slot) {
    const entry = Array.from(loadsyms).find((symbol) => symbol.range !== SYM.CONTROL && symbol.range !== SYM.INVALID && symbol.idx === slot);
    return cstrToText(entry.name);
}

/** The SYMBOLS overrides (go.ov_*_syms) in slot order, but the boulder option's (boulderCodePoint). */
const overrides = (table) => (homes) => Array.from(homes.go[table]).flatMap((codePoint, slot) =>
    (codePoint && !(slot === BOULDER && codePoint === boulderOf(homes)) ? [{ symbol: symbolName(slot), codePoint }] : []));

/** The status-highlight rules (botl.c): none yet, see launchOnly(). */
function highlightRules({ gb, gc }) {
    if (gb.blstats[0].some((field) => field.thresholds) || gc.cond_hilites.some(Boolean)) {
        throw new RangeError('livesnap: status highlight rules are not written yet');
    }
    return [];
}

/** The status conditions shown when active (botl.c condtests[], enabled), in condtests order. */
const shownConditions = () => Array.from(condtests).filter((test) => test.enabled).map((test) => cstrToText(test.useroption));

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
 * A field the import does not set yet: it must be what the record's nethackrc gave, which the
 * engine holds when the import reads it.
 */
const launchOnly = (read) => custom(read, (homes, wire) => {
    if (!isDeepStrictEqual(read(homes), wire)) throw new RangeError(`livesnap: ${JSON.stringify(wire)} differs from the launch options, and is not read yet`);
});

export const DISPLAY_OPTIONS = {
    useColor: bool('iflags.wc_color'),
    useInverse: bool('iflags.wc_inverse'),
    customColors: bool('iflags.customcolors'),
    customSymbols: bool('iflags.customsymbols'),
    primarySymbolSet: launchOnly(symbolSet(PRIMARYSET)),
    rogueSymbolSet: launchOnly(symbolSet(ROGUESET)),
    boulderCodePoint: launchOnly(boulderOf),
    primarySymbolOverrides: launchOnly(overrides('ov_primary_syms')),
    rogueSymbolOverrides: launchOnly(overrides('ov_rogue_syms')),
    warningCodePoints: custom(({ gw }) => Array.from(gw.warnsyms), ({ gw }, wire) => gw.warnsyms.set(wire)),
    // glyph customizations that differ from their set's own (dat/symbols): none yet
    primaryCustomGlyphOverrides: launchOnly(() => []),
    rogueCustomGlyphOverrides: launchOnly(() => []),
    hitPointBar: bool('iflags.wc2_hitpointbar'),
    // the status window's height follows the launch options: not set yet
    statusLines: launchOnly(named({ two: 2, three: 3 }, 'iflags.wc2_statuslines').read),
    statusHighlightTurns: 'iflags.hilite_delta',
    statusHighlightRules: launchOnly(highlightRules),
    statusConditions: launchOnly(shownConditions),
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
    menuColorRules: launchOnly(menuColorRules),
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
