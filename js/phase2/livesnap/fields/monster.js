// js/phase2/livesnap/fields/monster.js: the Monster record (phase2/state/FIELDS.md section 6)
// of a struct monst, and its MonsterExtra arms (struct mextra).
import { bool, coord, custom, int64, key, keyOrNull, named } from './convert.js';
import { chainIds } from './ids.js';
import { appearanceRecord, appearanceInto } from './glyphs.js';

const NON_PM = -1;
const I_SPECIAL = 0x20000000;   // misc_worn_check's "reassess gear" bit (worn.c), not a worn slot

// mstate (monst.h): where the monster is, and the transit bits beside it
const MON = { OFFMAP: 0x1, DETACH: 0x2, MIGRATING: 0x4, LIMBO: 0x8, BUBBLEMOVE: 0x10, ENDGAME_FREE: 0x20,
    ENDGAME_MIGR: 0x40, OBLITERATE: 0x80, STILL_ARRIVING: 0x100 };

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

const EXTRA = {
    givenName: custom((mon, cx) => (mon.mextra?.mgivenname ? cx.text(mon.mextra.mgivenname) : null),
        (mon, wire, cx) => (wire === null ? undefined : cx.nameMonster(mon, wire))),
    pet: extraArm('edog', PET),
    vaultGuard: extraArm('egd', null),
    priest: extraArm('epri', null),
    shopkeeper: extraArm('eshk', null),
    minion: extraArm('emin', null),
    bones: extraArm('ebones', null),
};

/** The fields of every monster. */
export const MONSTER = {
    id: custom((mon) => `monster:${mon.m_id}`, (mon, wire) => { mon.m_id = Number(wire.slice('monster:'.length)); }),
    species: key('monster', 'mnum'),
    originalShapechangerSpecies: keyOrNull('monster', 'cham', NON_PM),
    placement: custom(placementOf, (mon, wire) => { mon.mstate |= PLACEMENT_STATE[wire]; }),
    position: custom((mon, cx) => (placementOf(mon, cx) === 'floor' || mon.mx || mon.my ? [mon.mx, mon.my] : null),
        (mon, wire) => { [mon.mx, mon.my] = wire ?? [0, 0]; }),
    believedHeroPosition: coord('mux', 'muy'),
    track: custom((mon) => Array.from(mon.mtrack, (c) => [c.x, c.y]),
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
    wormState: custom((mon) => (mon.wormno ? { kind: 'level worm', wormId: `worm:${mon.wormno}` } : { kind: 'none' }),
        (mon, wire) => { mon.wormno = wire.kind === 'level worm' ? Number(wire.wormId.slice('worm:'.length)) : 0; }),
    extra: EXTRA,
};

