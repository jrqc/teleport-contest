// js/adapter/livesnap/fields/monster.js: the Monster record (phase2/state/FIELDS.md section 6)
// of a struct monst, and its MonsterExtra arms (struct mextra).
import { bool, coord, custom, int64, key, keyOrNull, named, text } from './convert.js';
import { ptrConst } from '../../../crt/mem.js';
import * as $c from '../../../crt/index.js';
import * as $T from '../../../nh/types.js';
import { alloc } from '../../../nh/alloc.js';
import { staticValue } from './engine.js';
import { linked, listOf } from '../lists.js';
import { chainIds, levelId, roomId, roomIndex, roomNumber } from './ids.js';
import { terrainFlagState } from './level.js';
import { appearanceRecord, appearanceInto } from './glyphs.js';
import { MON, TERRAIN_FALLOUT_MASK } from '../../../nh/monst.h.js';
import { MIGR } from '../../../nh/dungeon.h.js';
import { ledger_to_dlev, ledger_to_dnum } from '../../../nh/dungeon.js';
import { enumeration } from '../ruleset.js';
import { levelAddress } from './dungeon.js';
import { ledgerOf, levelIdOf } from './ids.js';

const NON_PM = -1;
const I_SPECIAL = 0x20000000;   // misc_worn_check's "reassess gear" bit (worn.c), not a worn slot

// mstate (monst.h, MON): where the monster is, and the transit bits beside it

/**
 * A long worm's wormno: on a level its worm number (worm:<n>); while it migrates, the count of
 * segments it will grow back (dog.c migrate_to_level() keeps that in wormno).
 */
const wormState = custom(
    (mon) => (!mon.wormno ? { kind: 'none' }
        : mon.mstate & MON.MIGRATING ? { kind: 'detached segments', segmentCount: mon.wormno }
            : { kind: 'level worm', wormId: `worm:${mon.wormno}` }),
    (mon, wire) => { mon.wormno = { none: 0, 'level worm': Number(wire.wormId?.slice('worm:'.length)), 'detached segments': wire.segmentCount }[wire.kind]; });

/** The placement of `mon`: its mstate, and the list that holds it (cx.following). */
function placementOf(mon, cx) {
    if (mon.mstate & MON.LIMBO) return 'limbo';
    if (mon.mstate & MON.MIGRATING) return 'migrating';
    if (cx.following?.has(mon)) return 'following';
    if (mon.mhp < 1) return 'deleted';
    if (mon.mstate & MON.DETACH) return 'detached';
    return 'floor';
}
const PLACEMENT_STATE = { floor: 0, following: 0, deleted: MON.DETACH, detached: MON.DETACH, migrating: MON.MIGRATING, limbo: MON.MIGRATING | MON.LIMBO };

/**
 * A pending migration (placement migrating or limbo; limbo is MIGRATING | LIMBO). dog.c
 * migrate_to_level() keeps it in members the monster does not use off the map: mux, muy the
 * destination level; mtrack[0] the arrival mode (x) and direction bits (y: 1 arriving from a
 * deeper level, 2 leaving the Wizard's Tower); mtrack[1] the preferred square; mtrack[2] the
 * level it left. mon_arrive() reads them and clears the track, so mtrack[3] is never read.
 */
const migrating = (mon) => (mon.mstate & (MON.MIGRATING | MON.LIMBO)) !== 0;
/** A migration field: written only while one is pending (FIELDS.md 6: every other placement prohibits it). */
const migration = (read, write) => custom((mon) => (migrating(mon) ? read(mon) : undefined),
    async (mon, wire) => { if (wire !== undefined) await write(mon, wire); });
const MIGRATION = {
    destinationLevel: migration((mon) => levelIdOf({ dnum: mon.mux, dlevel: mon.muy }), async (mon, id) => {
        mon.mux = await ledger_to_dnum(ledgerOf(id));
        mon.muy = await ledger_to_dlev(ledgerOf(id));
    }),
    arrivalMode: migration((mon) => enumeration('migrationArrival').keyOf(mon.mtrack[0].x),
        (mon, wire) => { mon.mtrack[0].x = enumeration('migrationArrival').valueOf(wire); }),
    preferredPosition: migration((mon) => [mon.mtrack[1].x, mon.mtrack[1].y], (mon, [x, y]) => { mon.mtrack[1].x = x; mon.mtrack[1].y = y; }),
    originLevel: migration((mon) => levelAddress({ dnum: mon.mtrack[2].x, dlevel: mon.mtrack[2].y }), async (mon, address) => {
        mon.mtrack[2].x = await ledger_to_dnum(address.ledger);
        mon.mtrack[2].y = await ledger_to_dlev(address.ledger);
    }),
    arrivingFromDeeperLevel: migration((mon) => (mon.mtrack[0].y & 1) !== 0, (mon, up) => { if (up) mon.mtrack[0].y |= 1; }),
    originWasWizardTower: migration((mon) => (mon.mtrack[0].y & 2) !== 0, (mon, tower) => { if (tower) mon.mtrack[0].y |= 2; }),
};

/**
 * mstate bits no typed field names (FIELDS.md 6, Monster.unmodeledState): an off-map bit
 * m_into_limbo() can leave on a migrating monster, a parked vault guard, and terrain-fallout
 * bits pending until the next monster phase. When any is set the record carries the whole
 * word, which a reader applies after the typed fields (it is the table's last field).
 */
const UNMODELED_STATE = MON.OFFMAP | MON.PARKED | TERRAIN_FALLOUT_MASK;
const unmodeledState = custom((mon) => (mon.mstate & UNMODELED_STATE ? { mstate: mon.mstate } : {}),
    (mon, wire) => { if (wire.mstate !== undefined) mon.mstate = wire.mstate; });

/** A bit of mstate as a boolean. */
const stateBit = (bit) => custom(
    (mon) => !!(mon.mstate & bit),
    (mon, wire) => { mon.mstate = wire ? mon.mstate | bit : mon.mstate & ~bit; });

/** A count of `struct coord` as [x, y]. */
const xy = (path) => coord(`${path}.x`, `${path}.y`);

const STATUSES = {
    female: bool('female'), invisible: bool('minvis'), invisibilityBlocked: bool('invis_blkd'),
    intrinsicallyInvisible: bool('perminvis'), cancelled: bool('mcan'), buried: bool('mburied'),
    undetected: bool('mundetected'), canSee: bool('mcansee'), revived: bool('mrevived'), cloned: bool('mcloned'),
    vengeful: bool('mavenge'), fleeing: bool('mflee'), sleeping: bool('msleeping'), stunned: bool('mstun'),
    canMove: bool('mcanmove'), confused: bool('mconf'), peaceful: bool('mpeaceful'), trapped: bool('mtrapped'),
    leashed: bool('mleashed'), shopkeeper: bool('isshk'), minion: bool('isminion'), vaultGuard: bool('isgd'),
    priest: bool('ispriest'), wizard: bool('iswiz'), temporarilyLit: bool('mtemplit'), everSeen: bool('meverseen'),
    currentlySpotted: bool('mspotted'), wandExperienced: bool('mwandexp'), generatedWithLevel: bool('mgenmklev'),
};

const TRANSIT = {
    bubbleMoving: stateBit(MON.BUBBLEMOVE), endgameFree: stateBit(MON.ENDGAME_FREE),
    endgameMigrating: stateBit(MON.ENDGAME_MIGR), obliterate: stateBit(MON.OBLITERATE),
    stillArriving: stateBit(MON.STILL_ARRIVING),
};

// ---- MonsterExtra: one table per arm, over the struct mextra points to ----
/** An extra arm: the record of `mextra[name]` by `table`, null when the monster has none. */
const extraArm = (name, table) => custom(
    (mon, cx) => {
        if (!mon.mextra?.[name]) return null;
        if (!table) throw new RangeError(`livesnap: monster extra '${name}' is not written yet`);
        return { parentMonster: `monster:${mon.m_id}`, ...cx.toWire(table, mon.mextra[name]) };
    },
    (mon, wire, cx) => (wire === null ? undefined : cx.attachExtra(mon, name, table, wire)));

const PET = {
    lastDropMove: int64('droptime'), lastDropDistance: 'dropdist', apport: 'apport',
    lastWhistleMove: int64('whistletime'), hungryAtMove: int64('hungrytime'), previousGoal: xy('ogoal'),
    abuse: 'abuse', revivals: 'revivals', maximumHpPenalty: 'mhpmax_penalty', heroTriedToKill: bool('killed_by_u'),
};

// struct epri (mextra.h): a temple priest's shrine and the times of the hero's visits
const PRIEST = {
    shrineAlignment: key('alignment', 'shralign', 'cValue'), shrineRoom: roomNumber('shroom'),
    shrinePosition: xy('shrpos'), shrineLevel: levelId('shrlevel'), cheapskateCount: 'cheapskate_count',
    lastIntoneMove: int64('intone_time'), lastEnterMove: int64('enter_time'),
    lastHostileMove: int64('hostile_time'), lastPeacefulMove: int64('peaceful_time'),
};

// struct emin (mextra.h): a minion's god
const MINION = { alignment: key('alignment', 'min_align', 'cValue'), renegade: bool('renegade') };

// struct bill_x (shk.h): an unpaid object on a shopkeeper's bill, or one used up unpaid
const BILL_ENTRY = {
    objectId: custom((bp) => `object:${bp.bo_id}`, (bp, id) => { bp.bo_id = Number(id.slice('object:'.length)); }),
    usedUp: bool('useup'), unitPrice: int64('price'), usedQuantity: int64('bquan'),
};

// eshk.bill_p is (struct bill_x *) -1000 while the hero waits in a shop whose shopkeeper is away
// (shk.c u_entered_shop()); otherwise a reader points it at bill[0], as shk.c restshk() does
const AWAY_SENTINEL = ptrConst(-1000);

// struct fakecorridor (vault.h): a square of a vault guard's temporary corridor and the terrain it replaced
const FAKE_CORRIDOR = { position: coord('fx', 'fy'), state: terrainFlagState('ftyp', 'flags') };

// struct egd (mextra.h): a vault guard's errand. vroom is a plain rooms[] index (FIELDS.md 8.3).
const VAULT_GUARD = {
    restoreCursor: 'fcbeg', constructedLength: 'fcend',
    vaultRoom: custom((egd) => roomId(egd.vroom), (egd, id) => { egd.vroom = roomIndex(id); }),
    goal: coord('gdx', 'gdy'), previousPosition: coord('ogx', 'ogy'), homeLevel: levelId('gdlevel'),
    warningCount: 'warncnt', dropGoldDemandCount: 'dropgoldcnt', released: bool('gddone'), witnessFlags: int64('witness'),
    fakeCorridor: custom(
        (egd, cx) => Array.from({ length: egd.fcend }, (_, i) => cx.toWire(FAKE_CORRIDOR, egd.fakecorr[i])),
        async (egd, wire, cx) => { for (const [i, square] of wire.entries()) await cx.fromWire(FAKE_CORRIDOR, square, egd.fakecorr[i]); }),
};

// struct eshk (mextra.h): a shopkeeper's shop, bill and accounts with the hero
const SHOPKEEPER = {
    robbed: int64('robbed'), credit: int64('credit'), debit: int64('debit'), loan: int64('loan'),
    shopType: key('roomType', 'shoptype'), shopRoom: roomNumber('shoproom'),
    following: bool('following'), surcharge: bool('surcharge'), dismissKops: bool('dismiss_kops'),
    homePosition: xy('shk'), doorPosition: xy('shd'), shopLevel: levelId('shoplevel'),
    bill: custom(
        (eshk, cx) => Array.from({ length: eshk.billct }, (_, i) => cx.toWire(BILL_ENTRY, eshk.bill[i])),
        async (eshk, wire, cx) => {
            eshk.billct = wire.length;
            for (const [i, entry] of wire.entries()) await cx.fromWire(BILL_ENTRY, entry, eshk.bill[i]);
        }),
    occupancyRecheckPending: custom((eshk) => eshk.bill_p === AWAY_SENTINEL,
        (eshk, pending) => { eshk.bill_p = pending ? AWAY_SENTINEL : eshk.bill[0]; }),
    breakSequence: 'break_seq', sequenceWasPeaceful: bool('seq_peaceful'), visitCount: 'visitct',
    customerName: text('customer'), shopkeeperName: text('shknam'),
};

// struct ebones (mextra.h): the hero a bones level's ghost or mummy was (bones.c savebones())
const BONES = {
    role: key('role', 'role'), race: key('race', 'race'),
    oldAlignment: { type: key('alignment', 'oldalign.type', 'cValue'), record: 'oldalign.record', abuse: 'oldalign.abuse' },
    experienceLevelAtDeath: 'deathlevel', luck: 'luck', species: key('monster', 'mnum'),
    female: bool('female'), demigod: bool('demigod'), crowned: bool('crowned'),
};

const EXTRA = {
    givenName: custom((mon, cx) => (mon.mextra?.mgivenname ? cx.text(mon.mextra.mgivenname) : null),
        (mon, wire, cx) => (wire === null ? undefined : cx.nameMonster(mon, wire))),
    pet: extraArm('edog', PET),
    vaultGuard: extraArm('egd', VAULT_GUARD),
    priest: extraArm('epri', PRIEST),
    shopkeeper: extraArm('eshk', SHOPKEEPER),
    minion: extraArm('emin', MINION),
    bones: extraArm('ebones', BONES),
};

/** The fields of every monster. */
export const MONSTER = {
    id: custom((mon) => `monster:${mon.m_id}`, (mon, wire) => { mon.m_id = Number(wire.slice('monster:'.length)); }),
    species: key('monster', 'mnum'),
    originalShapechangerSpecies: keyOrNull('monster', 'cham', NON_PM),
    placement: custom(placementOf, (mon, wire) => { mon.mstate |= PLACEMENT_STATE[wire]; }),
    position: custom((mon, cx) => (placementOf(mon, cx) === 'floor' || mon.mx || mon.my ? [mon.mx, mon.my] : null),
        (mon, wire) => { [mon.mx, mon.my] = wire ?? [0, 0]; }),
    // [0, 0] and [] while a migration is pending: its fields (MIGRATION) hold those members then
    believedHeroPosition: custom((mon) => (migrating(mon) ? [0, 0] : [mon.mux, mon.muy]), (mon, [x, y]) => { mon.mux = x; mon.muy = y; }),
    track: custom((mon) => (migrating(mon) ? [] : Array.from(mon.mtrack, (c) => [c.x, c.y])),
        (mon, wire) => wire.forEach(([x, y], i) => { mon.mtrack[i].x = x; mon.mtrack[i].y = y; })),
    goal: xy('mgoal'),
    hitPoints: 'mhp',
    maximumHitPoints: 'mhpmax',
    level: 'm_lev',
    alignmentValue: 'malign',
    movement: 'movement',
    speed: named({ normal: 0, slowed: 1, fast: 2 }, 'mspeed'),
    intrinsicSpeed: named({ normal: 0, slowed: 1, fast: 2 }, 'permspeed'),
    lastMove: int64('mlstmv'),
    specialCooldown: 'mspec_used',
    eatingTurns: 'meating',
    tameness: 'mtame',
    fleeTurns: 'mfleetim',
    blindTurns: 'mblinded',
    frozenTurns: 'mfrozen',
    strategy: int64('mstrategy'),
    trapKnowledge: int64('mtrapseen'),
    transitState: TRANSIT,
    ...MIGRATION,
    speciesLeftovers: custom((mon) => (mon.migflags & MIGR.LEFTOVERS) !== 0,
        (mon, wire) => { if (wire) mon.migflags |= MIGR.LEFTOVERS; }),
    intrinsicResistances: int64('mintrinsics'),
    extrinsicResistances: int64('mextrinsics'),
    observedHeroResistances: int64('seen_resistance'),
    statuses: STATUSES,
    appearance: custom(appearanceRecord, (mon, wire) => appearanceInto(mon, wire)),
    inventory: custom((mon, cx) => chainIds(mon.minvent, cx), () => {}),   // linked by the part's ordering pass
    wielded: custom((mon, cx) => cx.ref(mon.mw), (mon, wire, cx) => { mon.mw = cx.resolve(wire); }),
    wornMask: custom((mon) => String(mon.misc_worn_check & ~I_SPECIAL),
        (mon, wire) => { mon.misc_worn_check = (mon.misc_worn_check & I_SPECIAL) | Number(wire); }),
    gearRecheckPending: custom((mon) => !!(mon.misc_worn_check & I_SPECIAL),
        (mon, wire) => { if (wire) mon.misc_worn_check |= I_SPECIAL; }),
    weaponPreference: key('weaponCheck', 'weapon_check'),
    wormState,
    extra: EXTRA,
    unmodeledState,
};


// ---- LongWorm (FIELDS.md 9.6): worm.c's segments of worm n, wtails[n] (the tail end) to
// wheads[n] (a helper segment under the head), and the move it next grows at, wgrowtime[n] ----
const worm = (name) => staticValue('worm', name);

/** The segments of worm `mon`, tail first, as [x, y]; the import links new ones (worm.c newseg()). */
const segments = custom(
    (mon) => listOf(worm('wtails')[mon.wormno], 'nseg').map((seg) => [seg.wx, seg.wy]),
    async (mon, squares) => {
        const chain = [];
        for (const [x, y] of squares) chain.push(Object.assign($c.asRec(await alloc($T.wseg.$size), $T.wseg, $T.wseg.$size), { wx: x, wy: y }));
        worm('wtails')[mon.wormno] = linked(chain, 'nseg');
        worm('wheads')[mon.wormno] = chain.at(-1);
    });

/** The fields of a long worm, read into its monster (whose wormno the monster record gave). */
export const LONG_WORM = {
    id: custom((mon) => `worm:${mon.wormno}`, () => {}),
    monster: custom((mon, cx) => cx.ref(mon), () => {}),
    segments,
    nextGrowthMove: custom((mon) => String(worm('wgrowtime')[mon.wormno]), (mon, wire) => { worm('wgrowtime')[mon.wormno] = Number(wire); }),
};
