// js/adapter/livesnap/fields/glyphs.js: a glyph (include/display.h) as a RememberedGlyph or
// DrawnGlyph record (phase2/state/FIELDS.md 5.1 "Each underlying glyph ...", 8.2, presentation),
// and a monster's disguise as a MonsterAppearance. The glyph numbers are blocks: each block
// below is one kind of record, and a glyph's place in its block is the record's species,
// object, symbol or level.
import { GLYPH, GLYPH_INVISIBLE, GLYPH_NOTHING, GLYPH_TRAP_OFF, GLYPH_UNEXPLORED, NO_GLYPH } from '../../../nh/display.h.js';
import { S } from '../../../nh/defsym.h.js';
import { M_AP } from '../../../nh/monst.h.js';
import { newmcorpsenm } from '../../../nh/makemon.js';
import { CORPSE, EGG, FIGURINE, SLIME_MOLD, STATUE, TIN } from '../../../nh/objects.h.js';
import { NON_PM, NUMMONS } from '../../../nh/permonst.h.js';
import { NUM_OBJECTS } from '../../../nh/objclass.h.js';
import { enumeration } from '../ruleset.js';
import { custom } from './convert.js';
import { get, set } from '../records.js';

const species = (index) => enumeration('monster').keyOf(index);
const speciesIndex = (key) => enumeration('monster').valueOf(key);
const WALLS = S.trwall - S.vwall + 1;
const WARNINGS = 6;

/** The monster blocks: [first glyph, display gender, presentation]. */
const MONSTERS = [
    [GLYPH.MON_MALE_OFF, 'male', 'normal'], [GLYPH.MON_FEM_OFF, 'female', 'normal'],
    [GLYPH.PET_MALE_OFF, 'male', 'pet'], [GLYPH.PET_FEM_OFF, 'female', 'pet'],
    [GLYPH.RIDDEN_MALE_OFF, 'male', 'ridden'], [GLYPH.RIDDEN_FEM_OFF, 'female', 'ridden'],
    [GLYPH.DETECT_MALE_OFF, 'male', 'detected'], [GLYPH.DETECT_FEM_OFF, 'female', 'detected'],
];
/** The wall blocks: [first glyph, wall set]. */
const WALL_SETS = [
    [GLYPH.CMAP_MAIN_OFF, 'main'], [GLYPH.CMAP_MINES_OFF, 'Mines'], [GLYPH.CMAP_GEH_OFF, 'Gehennom'],
    [GLYPH.CMAP_KNOX_OFF, 'Fort Ludios'], [GLYPH.CMAP_SOKO_OFF, 'Sokoban'],
];
/** The altar glyphs, by alignment (include/display.h altar_unaligned ... altar_other: null, the Sanctum's). */
const ALTARS = ['unaligned', 'chaotic', 'neutral', 'lawful', null];
/** The other terrain blocks: [first glyph, first symbol, last symbol]. */
const TERRAIN = [
    [GLYPH.CMAP_A_OFF, S.ndoor, S.altar - 1],
    [GLYPH.CMAP_B_OFF, S.grave, S.vbeam - 1],
    [GLYPH.CMAP_C_OFF, S.digbeam, S.goodpos],
];
/** The object blocks: [first glyph, kind of detail, pile top]; corpses and statues are by species. */
const OBJECTS = [[GLYPH.OBJ_OFF, 'object', false], [GLYPH.OBJ_PILETOP_OFF, 'object', true]];
const BODIES = [[GLYPH.BODY_OFF, false], [GLYPH.BODY_PILETOP_OFF, true]];
const STATUES = [
    [GLYPH.STATUE_MALE_OFF, 'male', false], [GLYPH.STATUE_FEM_OFF, 'female', false],
    [GLYPH.STATUE_MALE_PILETOP_OFF, 'male', true], [GLYPH.STATUE_FEM_PILETOP_OFF, 'female', true],
];
const SWALLOW_SYMBOLS = ['swallow top left', 'swallow top center', 'swallow top right', 'swallow middle left',
    'swallow middle right', 'swallow bottom left', 'swallow bottom center', 'swallow bottom right'];

const within = (glyph, first, count) => glyph >= first && glyph < first + count;
const pileTop = (top) => (top ? { pileTop: true } : {});
const symbol = (index) => enumeration('mapSymbol').keyOf(index);
const symbolIndex = (key) => enumeration('mapSymbol').valueOf(key);

/** The record of glyph `glyph` (a RememberedGlyph, or a DrawnGlyph's swallow record). */
export function glyphRecord(glyph) {
    if (glyph === NO_GLYPH || glyph === GLYPH_UNEXPLORED) return { kind: 'unexplored' };
    if (glyph === GLYPH_NOTHING) return { kind: 'nothing' };
    if (glyph === GLYPH_INVISIBLE) return { kind: 'invisible monster' };
    if (within(glyph, GLYPH.WARNING_OFF, WARNINGS)) return { kind: 'warning', level: glyph - GLYPH.WARNING_OFF };
    for (const [first, gender, presentation] of MONSTERS) {
        if (within(glyph, first, NUMMONS)) return { kind: 'monster', species: species(glyph - first), gender, presentation };
    }
    for (const [first, top] of BODIES) {
        if (within(glyph, first, NUMMONS)) return { kind: 'object', ...pileTop(top), detail: { kind: 'corpse', species: species(glyph - first) } };
    }
    for (const [first, gender, top] of STATUES) {
        if (within(glyph, first, NUMMONS)) return { kind: 'object', ...pileTop(top), detail: { kind: 'statue', species: species(glyph - first), gender } };
    }
    for (const [first, , top] of OBJECTS) {
        if (within(glyph, first, NUM_OBJECTS)) return { kind: 'object', ...pileTop(top), detail: objectDetail(glyph - first) };
    }
    if (within(glyph, GLYPH_TRAP_OFF, S.vbeam - S.arrow_trap)) return { kind: 'trap', trap: enumeration('trap').keyOf(glyph - GLYPH_TRAP_OFF + 1) };
    if (glyph === GLYPH.CMAP_STONE_OFF) return { kind: 'terrain', symbol: symbol(S.stone) };
    for (const [first, wallSet] of WALL_SETS) {
        if (within(glyph, first, WALLS)) return { kind: 'terrain', symbol: symbol(S.vwall + glyph - first), wallSet };
    }
    if (within(glyph, GLYPH.ALTAR_OFF, ALTARS.length)) return { kind: 'terrain', symbol: symbol(S.altar), altarAlignment: ALTARS[glyph - GLYPH.ALTAR_OFF] };
    for (const [first, from, to] of TERRAIN) {
        if (within(glyph, first, to - from + 1)) return { kind: 'terrain', symbol: symbol(from + glyph - first) };
    }
    if (within(glyph, GLYPH.SWALLOW_OFF, NUMMONS * 8)) {
        const n = glyph - GLYPH.SWALLOW_OFF;
        return { kind: 'swallow', species: species(Math.floor(n / 8)), symbol: SWALLOW_SYMBOLS[n % 8] };
    }
    throw new RangeError(`livesnap: glyph ${glyph} has no record`);
}

/** An object glyph's detail: an object type, or a ruleset appearance row that is no creatable type. */
function objectDetail(otyp) {
    if (enumeration('object').byValue.has(otyp)) return { kind: 'object', object: enumeration('object').keyOf(otyp) };
    return { kind: 'appearance', appearance: enumeration('objectAppearance').keyOf(otyp) };
}

/** The glyph of record `record`; `unexplored` is `unexploredGlyph` (GLYPH_UNEXPLORED on the map, NO_GLYPH elsewhere). */
export function recordGlyph(record, unexploredGlyph = GLYPH_UNEXPLORED) {
    switch (record.kind) {
    case 'unexplored': return unexploredGlyph;
    case 'nothing': return GLYPH_NOTHING;
    case 'invisible monster': return GLYPH_INVISIBLE;
    case 'warning': return GLYPH.WARNING_OFF + record.level;
    case 'monster': {
        const [first] = MONSTERS.find(([, gender, presentation]) => gender === record.gender && presentation === record.presentation);
        return first + speciesIndex(record.species);
    }
    case 'object': {
        const { detail } = record, top = !!record.pileTop;
        if (detail.kind === 'corpse') return BODIES.find(([, t]) => t === top)[0] + speciesIndex(detail.species);
        if (detail.kind === 'statue') return STATUES.find(([, g, t]) => g === detail.gender && t === top)[0] + speciesIndex(detail.species);
        const otyp = detail.kind === 'object' ? enumeration('object').valueOf(detail.object) : enumeration('objectAppearance').valueOf(detail.appearance);
        return OBJECTS.find(([, , t]) => t === top)[0] + otyp;
    }
    case 'trap': return GLYPH_TRAP_OFF + enumeration('trap').valueOf(record.trap) - 1;
    case 'terrain': {
        const index = symbolIndex(record.symbol);
        if (index === S.stone) return GLYPH.CMAP_STONE_OFF;
        if (index >= S.vwall && index <= S.trwall) return WALL_SETS.find(([, wallSet]) => wallSet === (record.wallSet ?? 'main'))[0] + index - S.vwall;
        if (index === S.altar) return GLYPH.ALTAR_OFF + ALTARS.indexOf(record.altarAlignment ?? null);
        const [first, from] = TERRAIN.find(([, lo, hi]) => index >= lo && index <= hi);
        return first + index - from;
    }
    case 'swallow': return GLYPH.SWALLOW_OFF + speciesIndex(record.species) * 8 + SWALLOW_SYMBOLS.indexOf(record.symbol);
    default: throw new RangeError(`livesnap: no glyph for a '${record.kind}' record`);
    }
}

/**
 * A glyph field (RememberedGlyph) of the hero: u.bglyph and u.cglyph. As the kit's reference
 * records write them, C's zero-initialized value (u_init.c memsets u) is `unexplored`, not the
 * giant ant glyph 0 that FIELDS.md 5.1 names, and `unexplored` reads back as 0.
 */
export const heroGlyph = (path) => custom(
    (engine) => (get(engine, path) === 0 ? { kind: 'unexplored' } : glyphRecord(get(engine, path))),
    (engine, record) => set(engine, path, record.kind === 'unexplored' ? 0 : recordGlyph(record)));

/**
 * A monster's disguise (MonsterAppearance, FIELDS.md 6): m_ap_type with mappearance, of the
 * monster `monster(engine)` gives (the hero's is gy.youmonst).
 */
export const appearance = (monster) => custom(
    (engine) => appearanceRecord(monster(engine)),
    (engine, record) => appearanceInto(monster(engine), record));

// The detail a disguise keeps in mextra.mcorpsenm (makemon.c set_mimic_sym()): the species of
// a corpse, statue, figurine, egg or tin, a slime mold's fruit, an altar's alignment mask. Any
// other disguise's mcorpsenm is a stale value, which is no state (FIELDS.md 6): left out.
const SPECIES_OBJECTS = new Set([CORPSE, STATUE, FIGURINE, EGG, TIN]);
const AMASK_ALIGNMENT = { 0: 'unaligned', 1: 'chaotic', 2: 'neutral', 4: 'lawful' };   // align.h AM_*
const ALIGNMENT_AMASK = { unaligned: 0, chaotic: 1, neutral: 2, lawful: 4 };
const corpsenm = (mon) => mon.mextra?.mcorpsenm ?? NON_PM;   // NON_PM: mextra.h !has_mcorpsenm()

export function appearanceRecord(mon) {
    const record = disguise(mon);
    if (mon.m_ap_type & M_AP.F_DKNOWN) record.descriptionKnown = true;   // farlook saw its description
    return record;
}

function disguise(mon) {
    const seen = mon.mappearance;
    switch (mon.m_ap_type & M_AP.TYPMASK) {
    case M_AP.NOTHING: return { kind: 'self', value: null };
    case M_AP.MONSTER: return { kind: 'monster', value: species(seen) };
    case M_AP.OBJECT: {
        const record = { kind: 'object', value: enumeration('object').keyOf(seen) };
        if (SPECIES_OBJECTS.has(seen) && corpsenm(mon) !== NON_PM) record.objectSpecies = species(corpsenm(mon));
        if (seen === SLIME_MOLD) record.fruit = `fruit:${corpsenm(mon)}`;
        return record;
    }
    case M_AP.FURNITURE: {
        const record = { kind: 'map feature', value: symbol(seen) };
        // no mcorpsenm reads as AM_NONE (pray.c altarmask_at())
        if (seen === S.altar) record.altarAlignment = AMASK_ALIGNMENT[Math.max(corpsenm(mon), 0)];
        return record;
    }
    default: throw new RangeError(`livesnap: m_ap_type ${mon.m_ap_type} has no record`);
    }
}

export async function appearanceInto(mon, record) {
    switch (record.kind) {
    case 'self': mon.m_ap_type = M_AP.NOTHING; mon.mappearance = 0; break;
    case 'monster': mon.m_ap_type = M_AP.MONSTER; mon.mappearance = speciesIndex(record.value); break;
    case 'object': mon.m_ap_type = M_AP.OBJECT; mon.mappearance = enumeration('object').valueOf(record.value); break;
    case 'map feature': mon.m_ap_type = M_AP.FURNITURE; mon.mappearance = symbolIndex(record.value); break;
    default: throw new RangeError(`livesnap: no disguise is a '${record.kind}'`);
    }
    if (record.descriptionKnown) mon.m_ap_type |= M_AP.F_DKNOWN;
    const detail = record.objectSpecies != null ? speciesIndex(record.objectSpecies)
        : record.fruit !== undefined ? Number(record.fruit.slice('fruit:'.length))
            : record.altarAlignment !== undefined ? ALIGNMENT_AMASK[record.altarAlignment] : NON_PM;
    if (detail !== NON_PM) {
        await newmcorpsenm(mon);
        mon.mextra.mcorpsenm = detail;
    }
}

