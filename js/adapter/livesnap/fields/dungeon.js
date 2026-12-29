// js/adapter/livesnap/fields/dungeon.js: DungeonState (phase2/state/FIELDS.md 11.1): the
// dungeons (svd.dungeons[]), the branches (svb.branches), the special levels (svs.sp_levchn),
// the levels generated so far, and the special levels' anchors (svd.dungeon_topology).
import { Ptr, cstrToText } from '../../../crt/mem.js';
import { svd, svn } from '../../../nh/decl.js';
import { depth, ledger_no } from '../../../nh/dungeon.js';
import { bool, character, custom, named, text } from './convert.js';
import { levelIdOf, setLevel } from './ids.js';
import { staticValue } from './engine.js';

// d_flags.align is an alignment mask (align.h AM_*), not an aligntyp
const AMASK = { unaligned: 0, chaotic: 1, neutral: 2, lawful: 4 };
const VISITED = 0x01;   // level_info[].flags (dungeon.h)

/** The ruleset key of dungeon number `dnum`: its name. */
export const dungeonKey = (dnum) => cstrToText(new Ptr(svd.dungeons[dnum].dname, 0));

/** LevelAddress (FIELDS.md 3.1) of d_level `level`. */
export const levelAddress = (level) => ({
    levelId: levelIdOf(level),
    dungeon: dungeonKey(level.dnum),
    depth: depth(level),
    ledger: ledger_no(level),
});

export const DUNGEON = {
    displayName: text('dname'),
    prototype: text('proto'),
    bonesKey: character('boneid'),
    fillLevel: text('fill_lvl'),
    themedRooms: text('themerms'),
    entryLevelNumber: 'entry_lev',
    reachedLevelNumber: 'dunlev_ureached',
    levelCount: 'num_dunlevs',
    ledgerStart: 'ledger_start',
    depthStart: 'depth_start',
    alignment: named(AMASK, 'flags.align'),
    hellish: bool('flags.hellish'),
    mazeLike: bool('flags.maze_like'),
    rogueLike: bool('flags.rogue_like'),
    unconnected: bool('flags.unconnected'),
};

// branch types (dungeon.h BR_*) and end1_up
const BRANCH_TYPES = { stairs: 0, 'no endpoint A': 1, 'no endpoint B': 2, portal: 3 };
/** A branch end: a level, or 'unplaced' (dungeon.c places Fort Ludios's entrance on dungeon n_dgns until it is made). */
const endpoint = (end) => custom(
    (branch) => (branch[end].dnum === svn.n_dgns ? { kind: 'unplaced' } : { kind: 'level', level: levelIdOf(branch[end]), position: null }),
    (branch, wire) => (wire.kind === 'unplaced' ? Object.assign(branch[end], { dnum: svn.n_dgns, dlevel: 0 }) : setLevel(branch[end], wire.level)));
export const BRANCH = {
    id: custom((branch) => `branch:${branch.id}`, (branch, wire) => { branch.id = Number(wire.slice('branch:'.length)); }),
    endpointA: endpoint('end1'),
    endpointB: endpoint('end2'),
    type: named(BRANCH_TYPES, 'type'),
    endOrientation: named({ 'endpoint B upward': 0, 'endpoint A upward': 1 }, 'end1_up'),
};

export const SPECIAL_LEVEL = {
    key: text('proto'),
    level: custom((special) => levelIdOf(special.dlevel), (special, wire) => setLevel(special.dlevel, wire)),
    bonesKey: character('boneid'),
    variantCount: 'rndlevs',
    alignment: named(AMASK, 'flags.align'),
    flags: {
        town: bool('flags.town'), hellish: bool('flags.hellish'), mazeLike: bool('flags.maze_like'),
        rogueLike: bool('flags.rogue_like'), unconnected: bool('flags.unconnected'),
    },
};

// levelAnchors: the wire's name of each special level of dungeon_topology (d_<name>_level)
export const ANCHORS = {
    oracle: 'd_oracle_level', medusa: 'd_medusa_level', castle: 'd_stronghold_level', valley: 'd_valley_level',
    sanctum: 'd_sanctum_level', waterPlane: 'd_water_level', firePlane: 'd_fire_level', airPlane: 'd_air_level',
    earthPlane: 'd_earth_level', astralPlane: 'd_astral_level', questHome: 'd_qstart_level',
    questLocate: 'd_qlocate_level', questGoal: 'd_nemesis_level', minesEnd: 'd_mineend_level',
    sokobanEnd: 'd_sokoend_level', asmodeus: 'd_asmodeus_level', baalzebub: 'd_baalzebub_level',
    bigRoom: 'd_bigroom_level', fakeWizardPortal: 'd_portal_level', juiblex: 'd_juiblex_level',
    knox: 'd_knox_level', orcus: 'd_orcus_level', rogueLevel: 'd_rogue_level',
    wizardTower1: 'd_wiz1_level', wizardTower2: 'd_wiz2_level', wizardTower3: 'd_wiz3_level',
};
// the dungeons the ruleset names, by their dungeon_topology number (-1 or out of range: none)
export const DUNGEON_ROLES = {
    minesDungeon: 'd_mines_dnum', questDungeon: 'd_quest_dnum', sokobanDungeon: 'd_sokoban_dnum',
    towerDungeon: 'd_tower_dnum', tutorialDungeon: 'd_tutorial_dnum',
};

/** The direction mkmaze.c's movebubbles() next walks the Plane bubbles (its static `up`). */
export const bubbleTraversal = () => (staticValue('mkmaze', 'movebubbles$up') ? 'forward' : 'reverse');

export { VISITED };
