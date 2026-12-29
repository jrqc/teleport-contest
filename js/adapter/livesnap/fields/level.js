// js/adapter/livesnap/fields/level.js: the level part's records (phase2/state/FIELDS.md section 8
// and 9.1-9.3, 9.9): the map's columns, rooms, level flags, arrival regions, traps, engravings,
// stairs and the hero's track. The engine object is decl.js's namespace (engineGlobals) for the level being written.
import * as $T from '../../../nh/types.js';
import { asRec } from '../../../crt/alloc.js';
import { alloc } from '../../../nh/alloc.js';
import { svr } from '../../../nh/decl.js';
import { DOORINC } from '../../../nh/global.h.js';
import { enumeration } from '../ruleset.js';
import { bool, coord, custom, int64, key, named, text, noExtensions } from './convert.js';
import { get, set } from '../records.js';
import { Ptr, cstrToText } from '../../../crt/mem.js';
import { DUST, ENGRAVE, BURN, MARK, ENGR_BLOOD, HEADSTONE, actual_text, remembered_text, pristine_text } from '../../../nh/engrave.h.js';
import { glyphRecord, recordGlyph } from './glyphs.js';
import { levelIdOf, roomIndex, setLevel } from './ids.js';
import { staticValue } from './engine.js';

export const COLUMNS_X = 80;
export const ROWS_Y = 21;
const ROOMOFFSET = 3;

/** Element `i` of the C array that starts at record `first` (an allocated array of records). */
const element = (first, i) => first.__arr[first.__idx + i];

// ---- the map: one column per semantic cell fact, cells in row-major (y, x) order (8.2) ----
// struct rm's five flags bits mean different things on different terrain (include/rm.h's
// table). LAYOUTS lists, for each terrain, the columns those bits hold and the bits of each;
// bits the terrain names no column for are terrainTransitionResidue.
const WALL = { wallMode: 0x07, wallNonDiggable: 0x08, wallNonPassable: 0x10 };
const SOLID = { wallNonDiggable: 0x08, wallNonPassable: 0x10 };
const LAYOUTS = {
    stone: SOLID,
    'vertical wall': WALL, 'horizontal wall': WALL, 'top-left corner wall': WALL, 'top-right corner wall': WALL,
    'bottom-left corner wall': WALL, 'bottom-right corner wall': WALL, 'cross wall': WALL, 'tee-up wall': WALL,
    'tee-down wall': WALL, 'tee-left wall': WALL, 'tee-right wall': WALL, 'drawbridge wall': WALL,
    tree: { treeLooted: 0x01, treeSwarmReleased: 0x02, ...SOLID },
    'iron bars': SOLID,
    'secret door': { wallMode: 0x07, doorState: 0x08, doorTrapped: 0x10 },
    door: { doorState: 0x0f, doorTrapped: 0x10 },
    'drawbridge up': { drawbridgeDirection: 0x03, drawbridgeSubstrate: 0x1c },
    'drawbridge down': { drawbridgeDirection: 0x03, drawbridgeSubstrate: 0x1c },
    sink: { sinkLootedPudding: 0x01, sinkLootedDishwasher: 0x02, sinkLootedRing: 0x04 },
    throne: { throneLooted: 0x01 },
    fountain: { fountainLooted: 0x01, fountainWarned: 0x02 },
    ladder: { ladderDirection: 0x03 },
    ice: { iceOrigin: 0x18 },
    grave: { graveEmpty: 0x01 },
    altar: { altarAlignment: 0x07, altarShrine: 0x08, altarSanctum: 0x10 },
};

// The values of the columns that are no booleans, by their bits (C values: rm.h, align.h).
const DOOR_STATES = { 0: 'doorway', 1: 'broken', 2: 'open', 4: 'closed', 8: 'locked' };
const AMASK_ALIGNMENT = { 0: 'unaligned', 1: 'chaotic', 2: 'neutral', 4: 'lawful' };
const VALUES = {
    wallMode: { read: (bits) => bits, write: (v) => v },
    doorState: {
        read: (bits, terrain) => (terrain === 'secret door' ? (bits ? 'locked' : null) : DOOR_STATES[bits]),
        write: (v, terrain) => (terrain === 'secret door' ? (v === 'locked' ? 1 : 0) : Number(Object.keys(DOOR_STATES).find((b) => DOOR_STATES[b] === v))),
    },
    drawbridgeDirection: { read: (bits) => enumeration('drawbridgeDirection').keyOf(bits), write: (v) => enumeration('drawbridgeDirection').valueOf(v) },
    drawbridgeSubstrate: { read: (bits) => enumeration('drawbridgeSubstrate').keyOf(bits), write: (v) => enumeration('drawbridgeSubstrate').valueOf(v) },
    ladderDirection: { read: (bits) => enumeration('ladderDirection').keyOf(bits), write: (v) => enumeration('ladderDirection').valueOf(v) },
    iceOrigin: { read: (bits) => (bits ? enumeration('iceOrigin').keyOf(bits) : null), write: (v) => (v === null ? 0 : enumeration('iceOrigin').valueOf(v)) },
    altarAlignment: { read: (bits) => AMASK_ALIGNMENT[bits], write: (v) => Number(Object.keys(AMASK_ALIGNMENT).find((b) => AMASK_ALIGNMENT[b] === v)) },
};
const BOOLEAN = { read: (bits) => bits !== 0, write: (v, terrain, mask) => (v ? mask : 0) };

// Orientation: the terrain's own on walls, doors, bars and drawbridges; the bit means
// blessedftn on fountains and disturbed on graves; elsewhere only a retained 'horizontal' hint.
const ORIENTED = new Set([...Object.keys(LAYOUTS).filter((t) => LAYOUTS[t] === WALL), 'secret door', 'door', 'iron bars', 'drawbridge up', 'drawbridge down']);
const HORIZONTAL_MEANS = { fountain: 'fountainBlessed', grave: 'graveDisturbed' };

const terrainOf = (loc) => enumeration('terrain').keyOf(loc.typ);
const lowest = (mask) => mask & -mask;

/** The value of column `column` at cell `loc` from rm.flags, by the terrain's layout. */
function flagColumn(loc, column) {
    const terrain = terrainOf(loc);
    const mask = LAYOUTS[terrain]?.[column];
    if (mask === undefined) return undefined;
    return (VALUES[column] ?? BOOLEAN).read((loc.flags & mask) / lowest(mask), terrain);
}

/** rm.flags of a cell of `terrain`: its residue bits and each of its flag columns' value(column). */
function flagBits(terrain, residue, value) {
    let flags = residue;
    for (const [column, mask] of Object.entries(LAYOUTS[terrain] ?? {})) {
        flags |= (VALUES[column] ?? BOOLEAN).write(value(column), terrain, mask) * (VALUES[column] ? lowest(mask) : 1);
    }
    return flags;
}

/** TerrainFlagState (a square's terrain and its rm.flags as the map's columns name them): fields `typ` and `flags`. */
export const terrainFlagState = (typ, flags) => custom(
    (engine) => {
        const loc = { typ: get(engine, typ), flags: get(engine, flags) };
        const state = { terrain: terrainOf(loc), terrainTransitionResidue: CELL.terrainTransitionResidue(loc) };
        for (const column of Object.keys(LAYOUTS[state.terrain] ?? {})) state[column] = flagColumn(loc, column);
        return state;
    },
    (engine, state) => {
        set(engine, typ, enumeration('terrain').valueOf(state.terrain));
        set(engine, flags, flagBits(state.terrain, state.terrainTransitionResidue, (column) => state[column]));
    });

/** Each column's value at a cell (undefined: the column's default). */
const CELL = {
    terrain: (loc) => terrainOf(loc),
    orientation: (loc) => {
        const terrain = terrainOf(loc);
        if (HORIZONTAL_MEANS[terrain]) return null;
        if (ORIENTED.has(terrain)) return loc.horizontal ? 'horizontal' : 'vertical';
        return loc.horizontal ? 'horizontal' : null;
    },
    terrainTransitionResidue: (loc) => {
        const named = Object.values(LAYOUTS[terrainOf(loc)] ?? {}).reduce((all, mask) => all | mask, 0);
        return loc.flags & ~named;
    },
    fountainBlessed: (loc) => terrainOf(loc) === 'fountain' && !!loc.horizontal,
    graveDisturbed: (loc) => terrainOf(loc) === 'grave' && !!loc.horizontal,
    digDownAllowed: (loc) => terrainOf(loc) !== 'secret door' && !!loc.candig,
    arborealSecretDoor: (loc) => terrainOf(loc) === 'secret door' && !!loc.candig,
    lit: (loc) => !!loc.lit,
    wasLit: (loc) => !!loc.waslit,
    seenDirections: (loc) => loc.seenv,
    roomMembershipSearch: (loc) => (loc.roomno > 0 && loc.roomno < ROOMOFFSET ? enumeration('roomMembershipSearch').keyOf(loc.roomno) : null),
    room: (loc) => (loc.roomno >= ROOMOFFSET ? `room:${loc.roomno - ROOMOFFSET}` : null),
    roomEdge: (loc) => !!loc.edge,
};
const FLAG_COLUMNS = [...new Set(Object.values(LAYOUTS).flatMap((layout) => Object.keys(layout)))];

/** Every cell of the level's map (svl.level.locations[x][y]), row by row. */
function* cells(locations) {
    for (let y = 0; y < ROWS_Y; y++) for (let x = 0; x < COLUMNS_X; x++) yield [locations[x][y], x, y];
}

/** The map record (8.2): its columns, and the hero's memory of each cell. */
export const MAP = custom(
    (globals) => {
        const locations = globals.svl.level.locations;
        const columns = {};
        for (const column of [...Object.keys(CELL), ...FLAG_COLUMNS]) {
            const read = CELL[column] ?? ((loc) => flagColumn(loc, column) ?? null);
            columns[column] = Array.from(cells(locations), ([loc]) => read(loc) ?? null);
        }
        // a flag column is false, not null, where the terrain has no such flag
        for (const column of FLAG_COLUMNS) if (!VALUES[column]) columns[column] = columns[column].map((v) => v ?? false);
        const lastSeen = globals.svl.lastseentyp;
        return {
            width: COLUMNS_X, height: ROWS_Y, cellOrder: 'row-major-yx', columns,
            memory: {
                rememberedGlyph: Array.from(cells(locations), ([loc]) => glyphRecord(loc.glyph)),
                lastSeenTerrain: Array.from(cells(locations), ([, x, y]) => enumeration('terrain').keyOf(lastSeen[x][y])),
            },
        };
    },
    (globals, wire) => {
        const { columns, memory } = wire;
        let i = 0;
        for (const [loc, x, y] of cells(globals.svl.level.locations)) {
            const terrain = columns.terrain[i];
            loc.typ = enumeration('terrain').valueOf(terrain);
            loc.flags = flagBits(terrain, columns.terrainTransitionResidue[i], (column) => columns[column][i]);
            loc.horizontal = HORIZONTAL_MEANS[terrain] ? (columns[HORIZONTAL_MEANS[terrain]][i] ? 1 : 0) : (columns.orientation[i] === 'horizontal' ? 1 : 0);
            loc.candig = (terrain === 'secret door' ? columns.arborealSecretDoor[i] : columns.digDownAllowed[i]) ? 1 : 0;
            loc.lit = columns.lit[i] ? 1 : 0;
            loc.waslit = columns.wasLit[i] ? 1 : 0;
            loc.seenv = columns.seenDirections[i];
            loc.roomno = columns.room[i] !== null ? Number(columns.room[i].slice('room:'.length)) + ROOMOFFSET
                : columns.roomMembershipSearch[i] !== null ? enumeration('roomMembershipSearch').valueOf(columns.roomMembershipSearch[i]) : 0;
            loc.edge = columns.roomEdge[i] ? 1 : 0;
            loc.glyph = recordGlyph(memory.rememberedGlyph[i]);
            globals.svl.lastseentyp[x][y] = enumeration('terrain').valueOf(memory.lastSeenTerrain[i] ?? 'stone');
            i++;
        }
    });

// ---- rooms (8.3): main rooms in rooms[], subrooms in subrooms[] (rooms[MAXNROFROOMS + 1] on) ----
/** A room's id: its slot in svr.rooms[] (the cells' roomno less ROOMOFFSET). */
export const roomIdOf = (room) => `room:${room.__idx}`;
const FILL = { NONE: 0, NORMAL: 1, LEVEL_FLAGS: 2 };   // needfill (sp_lev.h)
export const ROOM = {
    id: custom(roomIdOf, () => {}),   // the slot the record is read into (the importer's choice)
    bounds: { lowX: 'lx', lowY: 'ly', highX: 'hx', highY: 'hy' },
    type: key('roomType', 'rtype'),
    originalType: key('roomType', 'orig_rtype'),
    lit: bool('rlit'),
    needsFilling: custom((room) => room.needfill !== FILL.NONE, (room, wire) => { room.needfill = wire ? FILL.NORMAL : FILL.NONE; }),
    fillingMode: custom((room) => (room.needfill === FILL.LEVEL_FLAGS ? 'level flags only' : undefined),
        (room, wire) => { if (wire === 'level flags only') room.needfill = FILL.LEVEL_FLAGS; }),
    needsJoining: bool('needjoining'),
    firstDoorIndex: 'fdoor',
    doorCount: 'doorct',
    irregular: bool('irregular'),
    roomNumberIndex: 'roomnoidx',
    subrooms: custom((room) => room.sbrooms.slice(0, room.nsubrooms).map(roomIdOf), (room, wire) => {
        room.nsubrooms = wire.length;
        wire.forEach((id, i) => { room.sbrooms[i] = svr.rooms[roomIndex(id)]; });
    }),
    resident: custom((room, cx) => cx.ref(room.resident), (room, wire, cx) => { room.resident = cx.resolve(wire); }),
};
/** needfill from the wire's two fields. */
export const fillOf = (wire) => (!wire.needsFilling ? FILL.NONE : wire.fillingMode === 'level flags only' ? FILL.LEVEL_FLAGS : FILL.NORMAL);

// ---- LevelFlags (8.1) ----
export const LEVEL_FLAGS = {
    fountainCount: 'nfountains', sinkCount: 'nsinks',
    hasShop: bool('has_shop'), hasVault: bool('has_vault'), hasZoo: bool('has_zoo'), hasCourt: bool('has_court'),
    hasMorgue: bool('has_morgue'), hasBeehive: bool('has_beehive'), hasBarracks: bool('has_barracks'),
    hasTemple: bool('has_temple'), hasSwamp: bool('has_swamp'), noTeleport: bool('noteleport'),
    hardFloor: bool('hardfloor'), noMagicMapping: bool('nommap'), heroMemory: bool('hero_memory'),
    shortSightedMonsters: bool('shortsighted'), graveyard: bool('graveyard'), sokobanRules: bool('sokoban_rules'),
    maze: bool('is_maze_lev'), cavernous: bool('is_cavernous_lev'), arboreal: bool('arboreal'),
    hasTown: bool('has_town'), wizardBones: bool('wizard_bones'), corridorMaze: bool('corrmaze'),
    randomMonsterGeneration: bool('rndmongen'), deathDrops: bool('deathdrops'), noAutoSearch: bool('noautosearch'),
    fumaroles: bool('fumaroles'), stormy: bool('stormy'), temperature: 'temperature',
    stasisUntilMove: int64('stasis_until'),
};

// ---- ArrivalState: the up and down arrival regions (struct dest_area) ----
const DEST_AREA = {
    area: { lowX: 'lx', lowY: 'ly', highX: 'hx', highY: 'hy' },
    exclusionArea: { lowX: 'nlx', lowY: 'nly', highX: 'nhx', highY: 'nhy' },
};

// ---- Stairway (9.3) ----
export const STAIRWAY = {
    id: custom((stair) => `stair:${stair.sx}:${stair.sy}`, () => {}),
    position: custom((stair) => [stair.sx, stair.sy], (stair, [x, y]) => { stair.sx = x; stair.sy = y; }),
    up: bool('up'),
    ladder: bool('isladder'),
    destinationLevel: custom((stair) => levelIdOf(stair.tolev), (stair, wire) => setLevel(stair.tolev, wire)),
    traversedByHero: bool('u_traversed'),
};

// ---- Trap (9.1): struct trap (trap.c maketrap()). launch is a teleportation trap's fixed
// destination (teledest) or a rolling boulder's start; the vl union holds the boulder's second
// start, a pit's mask of conjoined pits, or a squeaky board's note. Unset coordinates are -1, -1,
// and so is dst where the trap leads to no level. ----
const xy = (path) => coord(`${path}.x`, `${path}.y`);
/** A coordinate whose unset value (-1, -1) is an absent field. */
const xyOrUnset = (path) => custom(
    (trap) => { const c = get(trap, path); return c.x === -1 && c.y === -1 ? undefined : [c.x, c.y]; },
    (trap, wire) => { const c = get(trap, path); [c.x, c.y] = wire ?? [-1, -1]; });
const TRAP = {
    id: custom((trap) => `trap:${trap.tx}:${trap.ty}`, () => {}),
    position: coord('tx', 'ty'),
    type: key('trap', 'ttyp'),
    destinationLevel: custom((trap) => (trap.dst.dnum < 0 ? null : levelIdOf(trap.dst)),
        (trap, wire) => (wire === null ? undefined : setLevel(trap.dst, wire))),
    seen: bool('tseen'),
    triggeredOnce: bool('once'),
    madeByHero: bool('madeby_u'),
    extensions: noExtensions,
};
// the type-conditioned attributes; other types have none
const TRAP_KINDS = {
    'teleportation trap': { destinationPosition: xyOrUnset('launch') },
    'rolling boulder trap': { launchPosition: xy('launch'), secondaryLaunchPosition: xy('vl.v_launch2') },
    pit: { adjacentPitMask: 'vl.v_conjoined' },
    'spiked pit': { adjacentPitMask: 'vl.v_conjoined' },
    'squeaky board': { noteIndex: 'vl.v_tnote' },
};
/** The table of a trap of type `ttyp`. */
export const trapTable = (ttyp) => ({ ...TRAP, ...TRAP_KINDS[enumeration('trap').keyOf(ttyp)] });

// ---- Engraving (9.2): struct engr and its three texts, in the block after it, engr_szeach bytes
// apart (engrave.c make_engr_at()): actual, remembered, pristine. Wiping an engraving moves the
// pointers of the first two past leading spaces; the whole stored text is then the recoverable
// one. The import lays out the block (import.js newEngraving()), so the texts are only read here.
const ENGRAVING_TYPES = { dust: DUST, engraving: ENGRAVE, burn: BURN, mark: MARK, blood: ENGR_BLOOD, headstone: HEADSTONE };
const visibleText = (i) => custom((ep) => cstrToText(ep.engr_txt[i]), () => {});
const recoverableText = (i) => custom((ep) => {
    const stored = cstrToText(new Ptr(ep.engr_txt[i].buf, i * ep.engr_szeach));
    return stored === cstrToText(ep.engr_txt[i]) ? undefined : stored;
}, () => {});
export const ENGRAVING = {
    id: custom((ep) => `engraving:${ep.engr_x}:${ep.engr_y}`, () => {}),
    position: coord('engr_x', 'engr_y'),
    type: named(ENGRAVING_TYPES, 'engr_type'),
    completionMove: int64('engr_time'),
    actualText: visibleText(actual_text),
    rememberedText: visibleText(remembered_text),
    pristineText: visibleText(pristine_text),
    recoverableText: recoverableText(actual_text),
    recoverableRememberedText: recoverableText(remembered_text),
    guardsObjects: bool('guardobjects'),
    wipeproof: bool('nowipeout'),
    read: bool('eread'),
    revealed: bool('erevealed'),
    extensions: noExtensions,
};

// ---- CemeteryEntry and ShopDamage (9.8), ExclusionZone (8.1): the level's chains ----
/** A dead hero this level is the bones of (struct cemetery: bones.c savebones()), newest first. */
export const CEMETERY_ENTRY = {
    who: text('who'), deathReason: text('how'), deathDatetime: text('when'), position: coord('frpx', 'frpy'), known: bool('bonesknown'),
};

/** A shop wall, door or floor square awaiting repair (struct damage: shk.c add_damage()). */
export const SHOP_DAMAGE = {
    createdMove: int64('when'), repairCost: int64('cost'), position: coord('place.x', 'place.y'), originalTerrain: terrainFlagState('typ', 'flags'),
};

/** A region a level's creation keeps arrivals or monster generation out of (struct exclusion_zone, dungeon.h LR_). */
export const EXCLUSION_ZONE = {
    type: named({ 'down stair': 0, 'up stair': 1, portal: 2, branch: 3, teleport: 4, 'up teleport': 5, 'down teleport': 6, 'monster generation': 7 }, 'zonetype'),
    rectangle: { lowX: 'lx', highX: 'hx', lowY: 'ly', highY: 'hy' },
};

// ---- HeroTrack (9.9): track.c's circular buffer ----
const track = () => ({ count: staticValue('track', 'utcnt'), next: staticValue('track', 'utpnt'), slots: staticValue('track', 'utrack') });
export const HERO_TRACK = custom(
    () => {
        const { count, next, slots } = track();
        return { capacity: slots.length, count: count[0], nextIndex: next[0], slots: Array.from(slots, (c) => [c.x, c.y]) };
    },
    (globals, wire) => {
        const { count, next, slots } = track();
        count[0] = wire.count;
        next[0] = wire.nextIndex;
        wire.slots.forEach(([x, y], i) => { slots[i].x = x; slots[i].y = y; });
    });

/** The records of the level document that come straight from the engine's level state. */
export const LEVEL = {
    lastActiveMove: int64('svm.moves'),
    regionAllocationCapacity: 'gm.max_regions',
    flags: custom((globals, cx) => cx.toWire(LEVEL_FLAGS, globals.svl.level.flags), (globals, wire, cx) => cx.fromWire(LEVEL_FLAGS, wire, globals.svl.level.flags)),
    arrival: {
        upDestination: custom((globals, cx) => cx.toWire(DEST_AREA, globals.svu.updest), (globals, wire, cx) => cx.fromWire(DEST_AREA, wire, globals.svu.updest)),
        downDestination: custom((globals, cx) => cx.toWire(DEST_AREA, globals.svd.dndest), (globals, wire, cx) => cx.fromWire(DEST_AREA, wire, globals.svd.dndest)),
    },
    map: MAP,
    // svd.doors[0 .. doorindex): its capacity grows by DOORINC (mklev.c alloc_doors())
    doors: custom((globals) => Array.from({ length: globals.gd.doorindex }, (_, i) => element(globals.svd.doors, i)).map((c) => [c.x, c.y]),
        async ({ svd, gd }, wire) => {
            const capacity = Math.ceil(wire.length / DOORINC) * DOORINC;
            svd.doors = capacity ? asRec(await alloc(capacity * $T.nhcoord.$size), $T.nhcoord, $T.nhcoord.$size) : null;
            svd.doors_alloc = capacity;
            wire.forEach(([x, y], i) => Object.assign(element(svd.doors, i), { x, y }));
            gd.doorindex = wire.length;
        }),
    heroTrack: HERO_TRACK,
};

