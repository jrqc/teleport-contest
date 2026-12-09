// js/phase2/livesnap/export.js: session.exportLivesnap(): the record (phase2/state/FIELDS.md
// section 0, mazes-phase2-session-3) of the game standing at a command boundary.
import { u, flags, gf, gg, gi, gl, gm, gb, gp, gs, gt, gu, gy, iflags, program_state, svb, svc, sve, svi, svk, svl, svn, gn, svq, svr, svd, svs, svm, svt, svx, svy } from '../../nh/decl.js';
import * as $T from '../../nh/types.js';
import { memcpy } from '../../crt/index.js';
import { setnotworn, setworn } from '../../nh/worn.js';
import { M_AP } from '../../nh/monst.h.js';
import { $G } from '../../nh/globals.js';
import { wins } from '../../nh/wintty.js';
import { glyphRecord } from './fields/glyphs.js';
import { objects } from '../../nh/objects.js';
import { depth, ledger_no } from '../../nh/dungeon.js';
import { MAXNROFROOMS } from '../../nh/global.h.js';
import { EntityDirectory, ExportContext } from './context.js';
import { engineHomes } from './homes.js';
import { elide, enumValues } from './schema.js';
import { GAMEPLAY_FLAGS, IDENTITY, PLAYER, RNG, TIME } from './fields/global.js';
import { HERO } from './fields/hero.js';
import { objectTable } from './fields/object.js';
import { LONG_WORM, MONSTER } from './fields/monster.js';
import { LIGHT_SOURCE, TIMER, lightIdOf } from './fields/scheduler.js';
import { LS_OBJECT } from '../../nh/vision.h.js';
import { BL } from '../../nh/botl.h.js';
import { In_tutorial, Is_airlevel, Is_waterlevel } from '../../nh/dungeon.macros.js';
import { callbacks, hungerWarningCompleted, tutorialTransitionAvailable } from './fields/script.js';
import { REGION, regionIdOf, regionsInOrder } from './fields/region.js';
import { LEVEL, ROOM, STAIRWAY, ENGRAVING, COLUMNS_X, ROWS_Y, roomIdOf, trapTable, CEMETERY_ENTRY, SHOP_DAMAGE, EXCLUSION_ZONE } from './fields/level.js';
import { chainRecords } from './fields/convert.js';
import { ANCHORS, BRANCH, DUNGEON, DUNGEON_ROLES, SPECIAL_LEVEL, VISITED, bubbleTraversal, dungeonKey } from './fields/dungeon.js';
import { themedRoomsOrder } from './fields/lua.js';
import { APPEARANCE_DEFINITION, ARTIFACT_STATE, DELAYED_KILLER, IMMEDIATE_KILLER, LEVEL_MEMORY, MONSTER_VITALITY, OBJECT_DEFINITION, OBJECT_KNOWLEDGE, QUEST, knowsEgg, remainingOracles } from './fields/knowledge.js';
import { staticValue } from './fields/engine.js';
import { HISTORY_FACTS } from './fields/history.js';
import { COMMAND_CONTEXT } from './fields/command.js';
import { entriesOf, enumeration } from './ruleset.js';
import { levelIdOf } from './fields/ids.js';
import { RULESET } from './ruleset.js';
import { MAP_DESCRIPTIONS, MODULES, descriptionExtensions, modulesExtensions } from './fields/modules.js';
import { lineMoves } from './messagemoves.js';
import { levelMoves, setReadingKeptLevels } from './levelmoves.js';
import { DISPLAY_OPTIONS, MAP_WINDOW, statusHighlightRules } from './fields/presentation.js';
import { Ptr, cstrToText } from '../../crt/mem.js';
import { close_nhfile, get_freeing_nhfile, open_levelfile } from '../../nh/files.js';
import { REST } from '../../nh/hack.h.js';
import { getlev } from '../../nh/restore.js';
import { savelev } from '../../nh/save.js';
import { EngineState } from '../undo/state.js';

/** The records of a chain linked by `next`, from `first`. */
function chain(first, next) {
    const all = [];
    for (let entry = first; entry; entry = entry[next]) all.push(entry);
    return all;
}

/** Every object of the chains (linked by nobj) from `first`, with their contents, depth first. */
function objectsOf(first, into = []) {
    for (let obj = first; obj; obj = obj.nobj) {
        into.push(obj);
        objectsOf(obj.cobj, into);
    }
    return into;
}

/**
 * Who owns each record (FIELDS.md 10.1): the global part holds the hero's inventory, migrating
 * objects, bill objects and their contents; the current level's part its floor and buried objects.
 */
export function entitiesOf() {
    // the monsters between levels (migrating, and following the hero) are global (FIELDS.md 10.1)
    const monsters = [gm.migrating_mons, gm.mydogs].flatMap((first) => chain(first, 'nmon'));
    const objects = [gi.invent, gm.migrating_objs, gb.billobjs, gg.gmst_invent, ...monsters.map((mon) => mon.minvent)].flatMap((first) => objectsOf(first));
    return { global: { objects, monsters }, [levelIdOf(u.uz)]: levelEntities() };
}

/** The entities of the level in the engine: its monsters, and the objects on its floor, buried, and theirs. */
function levelEntities() {
    const monsters = chain(svl.level.monlist, 'nmon');
    return { monsters, objects: [svl.level.objlist, svl.level.buriedobjlist, ...monsters.map((mon) => mon.minvent)].flatMap((first) => objectsOf(first)) };
}

/** The records of `objects`, by id, in part `cx.part`. */
const objectRecords = (objects, cx) => Object.fromEntries(objects.map((obj) => [cx.idOf(obj), elide('object', cx.toWire(objectTable(obj.otyp), obj))]));

/** The records of `monsters`, by id. */
const monsterRecords = (monsters, cx) => Object.fromEntries(monsters.map((mon) => [cx.idOf(mon), elide('monster', cx.toWire(MONSTER, mon))]));

/** LevelAddress (FIELDS.md 3.1) of d_level `level`. */
export const levelAddress = (level) => ({
    levelId: levelIdOf(level),
    dungeon: dungeonKey(level.dnum),
    depth: depth(level),
    ledger: ledger_no(level),
});

/** The d_level of ledger number `ledger` (dungeon.c's ledger_to_dnum and ledger_to_dlev). */
function levelOfLedger(ledger) {
    const dnum = svd.dungeons.slice(0, svn.n_dgns).findIndex((d) => ledger > d.ledger_start && ledger <= d.ledger_start + d.num_dunlevs);
    return { dnum, dlevel: ledger - svd.dungeons[dnum].ledger_start };
}
const maxLedger = () => svd.dungeons[svn.n_dgns - 1].ledger_start + svd.dungeons[svn.n_dgns - 1].num_dunlevs;

/** DungeonState (FIELDS.md 11.1). `levelParts`: the ids of the levels the record has parts for. */
async function dungeonState(cx, levelParts) {
    const dungeons = {};
    for (let dnum = 0; dnum < svn.n_dgns; dnum++) {
        dungeons[dungeonKey(dnum)] = { ...cx.toWire(DUNGEON, svd.dungeons[dnum]), themedRoomsAlignmentOrder: await themedRoomsOrder(dnum) };
    }
    const branches = chain(svb.branches, 'next');
    const specials = chain(svs.sp_levchn, 'next');
    const seen = new Map(chain(svm.mapseenchn, 'next').map((m) => [ledger_no(m.lev), m]));
    const generated = {};
    for (let ledger = 1; ledger <= maxLedger(); ledger++) {
        const id = `level:${ledger}`;
        const visited = !!(svl.level_info[ledger].flags & VISITED);
        if (!visited && !seen.has(ledger) && !levelParts.has(id)) continue;
        const custom = seen.get(ledger)?.custom;
        generated[id] = { level: id, address: levelAddress(levelOfLedger(ledger)), visited, partExists: levelParts.has(id), annotation: custom ? cx.text(custom) : null };
    }
    const topology = svd.dungeon_topology;
    const dungeonRole = (field) => (topology[field] >= 0 && topology[field] < svn.n_dgns ? dungeonKey(topology[field]) : null);
    return {
        dungeons,
        branches: Object.fromEntries(branches.map((b) => [`branch:${b.id}`, cx.toWire(BRANCH, b)])),
        branchOrder: branches.map((b) => `branch:${b.id}`),
        specialLevels: Object.fromEntries(specials.map((sp, i) => [`special:${i + 1}`, cx.toWire(SPECIAL_LEVEL, sp)])),
        specialLevelOrder: specials.map((sp, i) => `special:${i + 1}`),
        generatedLevels: generated,
        mainDungeon: dungeonKey(0),
        ...Object.fromEntries(Object.entries(DUNGEON_ROLES).map(([name, field]) => [name, dungeonRole(field)])),
        levelAnchors: Object.fromEntries(Object.entries(ANCHORS).map(([name, field]) => [name, topology[field].dlevel ? levelIdOf(topology[field]) : null])),
        planeBubbleTraversal: bubbleTraversal(),
        invocationPosition: svi.inv_pos.x || svi.inv_pos.y ? [svi.inv_pos.x, svi.inv_pos.y] : null,
    };
}

/** The level's rooms: main rooms, then subrooms (FIELDS.md 8.1 roomOrder). */
const roomsOf = () => [...svr.rooms.slice(0, svn.nroom), ...svr.rooms.slice(MAXNROFROOMS + 1, MAXNROFROOMS + 1 + gn.nsubroom)];

/** The piles of floor objects (FIELDS.md 8.4): each cell's nexthere chain, row by row. */
function piles(cx) {
    const all = [];
    for (let y = 0; y < ROWS_Y; y++) {
        for (let x = 0; x < COLUMNS_X; x++) {
            const first = svl.level.objects[x][y];
            if (first) all.push({ at: [x, y], objects: pileIds(first, cx) });
        }
    }
    return all;
}
const pileIds = (first, cx) => {
    const ids = [];
    for (let obj = first; obj; obj = obj.v.v_nexthere) ids.push(cx.idOf(obj));
    return ids;
};

/** The current level's part (FIELDS.md 8.1). */
/**
 * WaterLevelState (FIELDS.md 9.10): the bubbles of the Plane of Water or the clouds of the Plane of
 * Air (mkmaze.c), in their list's forward order, numbered from 1 in it; null on other levels. The
 * bounds are the cells a bubble may occupy, inside the file statics' frame (gbxmin..gbxmax).
 */
function waterLevel() {
    if (!Is_waterlevel(u.uz) && !Is_airlevel(u.uz)) return null;
    const bubbles = chain(svb.bbubbles, 'next');
    const ids = bubbles.map((_, i) => `bubble:${i + 1}`);
    // the bubble the hero's next move may steer: one of this level's only while it is the hero's
    // (a kept level's file freed its bubbles, and movebubbles() clears it first on another level)
    const steering = bubbles.indexOf(staticValue('mkmaze', 'hero_bubble'));
    return {
        kind: Is_waterlevel(u.uz) ? 'water bubbles' : 'air clouds',
        bounds: { lowX: svx.xmin + 1, highX: svx.xmax - 1, lowY: svy.ymin + 1, highY: svy.ymax - 1 },
        bubbles: Object.fromEntries(bubbles.map((b, i) => [ids[i], {
            id: ids[i], origin: [b.x, b.y], velocity: { dx: b.dx, dy: b.dy },
            // bm[] (mk_bubble()): the width, the height, then one bit row per line
            width: b.bm[0], height: b.bm[1], rows: Array.from({ length: b.bm[1] }, (_, row) => b.bm[2 + row]),
        }])),
        order: ids,
        heroSteeringBubble: steering < 0 ? null : ids[steering],
    };
}

export function levelPart(state, directory, owned) {
    const levelId = levelIdOf(u.uz);
    const cx = new ExportContext(directory, levelId);
    const homes = engineHomes(state);
    const rooms = roomsOf();
    const stairs = chain(gs.stairs, 'next');
    const traps = chain(gf.ftrap, 'ntrap');
    const engravings = chain($G.head_engr, 'nxt_engr');
    const regions = regionsInOrder();
    // the level's long worms, by worm number (FIELDS.md 8.4)
    const worms = owned[levelId].monsters.filter((mon) => mon.wormno).sort((a, b) => a.wormno - b.wormno);
    return elide('levelDocument', {
        format: 'nethack-livesnap-level-1', schemaVersion: 1, ruleset: RULESET, partId: levelId, levelId,
        identity: levelAddress(u.uz),
        ...cx.toWire(LEVEL, homes),
        rooms: Object.fromEntries(rooms.map((room) => [roomIdOf(room), cx.toWire(ROOM, room)])),
        roomOrder: rooms.map(roomIdOf),
        entities: {
            monsters: monsterRecords(owned[levelId].monsters, cx),
            objects: objectRecords(owned[levelId].objects, cx),
            stairs: Object.fromEntries(stairs.map((stair) => [`stair:${stair.sx}:${stair.sy}`, cx.toWire(STAIRWAY, stair)])),
            traps: Object.fromEntries(traps.map((trap) => [`trap:${trap.tx}:${trap.ty}`, cx.toWire(trapTable(trap.ttyp), trap)])),
            engravings: Object.fromEntries(engravings.map((ep) => [`engraving:${ep.engr_x}:${ep.engr_y}`, cx.toWire(ENGRAVING, ep)])),
            lightSources: lightRecords(cx),
            regions: Object.fromEntries(regions.map((r) => [regionIdOf(r), cx.toWire(REGION, r)])),
            worms: Object.fromEntries(worms.map((mon) => [`worm:${mon.wormno}`, cx.toWire(LONG_WORM, mon)])),
            cemetery: chainRecords(svl.level.bonesinfo, CEMETERY_ENTRY, cx),
            shopDamage: chainRecords(svl.level.damagelist, SHOP_DAMAGE, cx),
        },
        ordering: {
            monsters: owned[levelId].monsters.map((mon) => cx.idOf(mon)),
            floorObjects: chain(svl.level.objlist, 'nobj').map((obj) => cx.idOf(obj)),
            buriedObjects: chain(svl.level.buriedobjlist, 'nobj').map((obj) => cx.idOf(obj)),
            piles: piles(cx),
            traps: traps.map((trap) => `trap:${trap.tx}:${trap.ty}`),
            engravings: engravings.map((ep) => `engraving:${ep.engr_x}:${ep.engr_y}`),
            stairs: stairs.map((stair) => `stair:${stair.sx}:${stair.sy}`),
            regions: regions.map(regionIdOf), lightSources: lights(cx).filter((l) => l.owner === levelId).map((l) => l.id),
            worms: worms.map((mon) => `worm:${mon.wormno}`),
        },
        exclusions: chainRecords(sve.exclusion_zones, EXCLUSION_ZONE, cx),
        waterLevel: waterLevel(),
        specialState: { kind: 'none', data: {} },
        extensions: descriptionExtensions(ledger_no(u.uz)),
    });
}

/** A map of the registry enumeration `name`'s keys to `record(entry)`. */
const byKey = (name, record) => Object.fromEntries(entriesOf(name).map((entry) => [entry.key, record(entry)]));

/** disco[]: the discovered object types, in its order. */
const discoveries = () => Array.from(svd.disco).filter((otyp) => otyp !== 0).map((otyp) => enumeration('object').keyOf(otyp));
/** The species whose eggs the hero recognizes (MV_KNOWS_EGG). */
const eggKnowledge = () => Object.fromEntries(entriesOf('monster').filter((e) => knowsEgg(svm.mvitals[e.cIndex])).map((e) => [e.key, true]));
/** mvitals[]: every species's vitality. */
const vitality = (cx) => byKey('monster', (entry) => cx.toWire(MONSTER_VITALITY, svm.mvitals[entry.cIndex]));

/** KnowledgeState (FIELDS.md 11.2). */
function knowledgeState(cx) {
    return {
        objectDiscoveries: discoveries(),
        objectTypeKnowledge: byKey('object', (entry) => cx.toWire(OBJECT_KNOWLEDGE, objects[entry.cIndex])),
        levelOverview: Object.fromEntries(chain(svm.mapseenchn, 'next').map((m) => [levelIdOf(m.lev), { level: levelIdOf(m.lev), ...cx.toWire(LEVEL_MEMORY, m) }])),
        eggKnowledge: eggKnowledge(),
        extensions: {},
    };
}

/** ProgressState (FIELDS.md 11.3). */
function progressState(cx) {
    const artiexist = staticValue('artifact', 'artiexist');
    const artidisco = staticValue('artifact', 'artidisco');
    const killer = svk.killer;
    return {
        quest: cx.toWire(QUEST, svq.quest_status),
        artifacts: byKey('artifact', (entry) => cx.toWire(ARTIFACT_STATE, artiexist[entry.cIndex])),
        artifactDiscoveryOrder: Array.from(artidisco).filter((a) => a !== 0).map((a) => enumeration('artifact').keyOf(a)),
        monsterVitality: vitality(cx),
        remainingOracles: remainingOracles(),
        castleTune: cx.text(new Ptr(svt.tune, 0)),
        immediateKiller: killer.name[0] ? cx.toWire(IMMEDIATE_KILLER, killer) : null,
        delayedKillers: chain(killer.next, 'next').map((k) => cx.toWire(DELAYED_KILLER, k)),
        extensions: {},
    };
}

/** StaticOverlays (FIELDS.md 11.4). */
function staticOverlays(cx) {
    return {
        fruits: chain(gf.ffruit, 'nextf').map((f) => ({ id: `fruit:${f.fid}`, name: cx.text(new Ptr(f.fname, 0)) })),
        objectDefinitions: byKey('object', (entry) => cx.toWire(OBJECT_DEFINITION, objects[entry.cIndex])),
        appearanceDefinitions: byKey('objectAppearance', (entry) => cx.toWire(APPEARANCE_DEFINITION, objects[entry.cIndex])),
        extensions: {},
    };
}

/** GlobalOrdering (FIELDS.md 10.2) and Scheduler (10.3). */
function globalOrdering(cx) {
    return {
        migratingMonsters: chain(gm.migrating_mons, 'nmon').map((m) => cx.idOf(m)),
        migratingObjects: chain(gm.migrating_objs, 'nobj').map((o) => cx.idOf(o)),
        billObjects: chain(gb.billobjs, 'nobj').map((o) => cx.idOf(o)),
        followersInTransit: chain(gm.mydogs, 'nmon').map((m) => cx.idOf(m)),
        lightSources: lights(cx).map(lightRef),
    };
}

/** A light source's ref from the global part. */
const lightRef = (l) => ({ $ref: `${l.owner === 'global' ? '' : l.owner}#/entities/lightSources/${l.id}` });

/** The light_base chain (FIELDS.md 9.4), each light with the part that owns it: its target's, the global part for the hero's. */
function lights(cx) {
    const global = cx.in('global');
    return chain(gl.light_base, 'next').map((ls) => {
        const target = ls.type === LS_OBJECT ? ls.id.a_obj : ls.id.a_monst;
        const owner = target === gy.youmonst ? 'global' : global.ref(target).$ref.split('#')[0] || 'global';
        return { ls, id: lightIdOf(ls), owner };
    });
}
const lightRecords = (cx) => Object.fromEntries(lights(cx).filter((l) => l.owner === cx.part).map((l) => [l.id, cx.toWire(LIGHT_SOURCE, l.ls)]));

/** The live queue's timers (FIELDS.md 9.5), by id: the export writes the current level only. */
function timerRecords(cx) {
    // a bones level's timers keep the dead game's ids (timeout.c restore_timers()): two timers with
    // one id have no exact record, since the record names each timer by its id (globalPart())
    const timers = chain(gt.timer_base, 'next');
    if (new Set(timers.map((t) => t.tid)).size < timers.length) throw new RangeError('livesnap: two timers share an id (a bones level kept its timer ids)');
    return Object.fromEntries(timers.map((t) => [`timer:${t.tid}`, cx.toWire(TIMER, t)]));
}

/**
 * TutorialSuspension (FIELDS.md 11.6): the game nh.gamestate() suspended as the hero entered the
 * tutorial, written by the live game's tables. Inside an undo capture, the tutorial's equipment
 * comes off, the suspended inventory (gmst_invent, in that chain's order) goes back on with each
 * item's worn mask, and u, disco[], mvitals[] and the spells are copied back from gmst_*, as
 * nhlua.c's nhl_gamestate() does at the tutorial's exit; the capture puts the live game back. What
 * nh.gamestate() does not keep is neutral: no travel, no bashing reminder, the hero's own looks,
 * and the ball and chain, which are the live game's.
 */
async function tutorialSuspension(cx) {
    const engine = new EngineState();
    const point = engine.capture();
    try {
        for (let obj = gi.invent; obj; obj = obj.nobj) await setnotworn(obj);
        gi.invent = gg.gmst_invent;
        for (let obj = gi.invent; obj; obj = obj.nobj) {
            const wornmask = obj.owornmask;
            obj.owornmask = 0;
            if (wornmask) await setworn(obj, wornmask);
        }
        memcpy(u, gg.gmst_ubak, $T.you.$size);
        memcpy(new Ptr([svd.disco], 0), gg.gmst_disco, svd.disco.length * svd.disco.BYTES_PER_ELEMENT);
        memcpy(new Ptr([svm.mvitals], 0), gg.gmst_mvitals, svm.mvitals.length * $T.mvitals.$size);
        memcpy(svs.spl_book[0], gg.gmst_spl_book[0], svs.spl_book.length * $T.spell.$size);
        svc.context.travel = 0;
        gu.unweapon = 0;
        Object.assign(gy.youmonst, { m_ap_type: M_AP.NOTHING, mappearance: 0 });
        $G.uball = $G.uchain = null;
        return { moves: String(gg.gmst_moves), hero: cx.toWire(HERO, u), objectDiscoveries: discoveries(), monsterVitality: vitality(cx), eggKnowledge: eggKnowledge() };
    } finally {
        engine.restore(point);
    }
}

/** TutorialState (FIELDS.md 11.6): the hunger warning's event, and the game suspended while the hero is in the tutorial. */
async function tutorialState(cx) {
    if (!!In_tutorial(u.uz) !== !!gg.gmst_stored) throw new Error('livesnap: the tutorial and its suspended game disagree');
    return { hungerWarningCompleted: await hungerWarningCompleted(), suspension: gg.gmst_stored ? await tutorialSuspension(cx) : null };
}

/** The global part (FIELDS.md 4.1), as far as it is written yet. */
export async function globalPart(state, directory, owned, others = []) {
    const cx = new ExportContext(directory, 'global');
    const homes = engineHomes(state);
    // the live queue's timers, then each other level's batch (FIELDS.md 10.3), and likewise the lights
    const timers = [timerRecords(cx), ...others.map((level) => level.timers)];
    const timerIds = timers.flatMap(Object.keys);
    const twin = timerIds.find((id, i) => timerIds.indexOf(id) !== i);
    if (twin) throw new RangeError(`livesnap: two timers are ${twin} (a bones level kept its timer ids)`);
    const ordering = globalOrdering(cx);
    ordering.lightSources.push(...others.flatMap((level) => level.lights));
    ordering.billObjects.push(...others.flatMap((level) => level.billObjects));   // each kept level's batch, by ledger
    return elide('globalDocument', {
        ruleset: RULESET,
        dungeon: await dungeonState(cx, new Set([...Object.keys(owned), ...others.map((level) => level.id)].filter((part) => part !== 'global'))),
        format: 'nethack-livesnap-global-1', schemaVersion: 1, partId: 'global',
        identity: cx.toWire(IDENTITY, homes),
        time: cx.toWire(TIME, homes),
        rng: cx.toWire(RNG, homes),
        player: cx.toWire(PLAYER, homes),
        gameplayFlags: cx.toWire(GAMEPLAY_FLAGS, homes),
        hero: cx.toWire(HERO, u),
        entities: {
            objects: Object.assign(objectRecords(owned.global.objects, cx), ...others.map((level) => level.billRecords)),
            monsters: monsterRecords(owned.global.monsters, cx), timers: Object.assign({}, ...timers), lightSources: lightRecords(cx),
        },
        knowledge: knowledgeState(cx),
        progress: progressState(cx),
        ordering,
        scheduler: { timerQueue: timerIds, extensions: {} },
        staticOverlays: staticOverlays(cx),
        commandContext: cx.toWire(COMMAND_CONTEXT, homes),
        // ScriptState (11.5): the tutorial's callbacks and transition hooks, and whether quest text has loaded
        scriptState: { kind: 'upstream-5.0.0', data: { callbacks: callbacks(), tutorialTransitionAvailable: tutorialTransitionAvailable(), questTextLoaded: staticValue('questpgr', 'questlua') !== null } },
        tutorial: await tutorialState(cx),
        extensions: modulesExtensions(),
    });
}

/** The parts written so far, by id. */
export async function parts(state) {
    const owned = entitiesOf();
    const directory = new EntityDirectory();
    const enter = (part, { objects, monsters }) => [...objects, ...monsters].forEach((e) => directory.add(e, part));
    for (const [part, entities] of Object.entries(owned)) enter(part, entities);
    const current = levelPart(state, directory, owned);
    const others = await otherLevels(state, directory, enter);
    const written = { global: await globalPart(state, directory, owned, others), [levelIdOf(u.uz)]: current };
    for (const level of others) written[level.id] = level.part;
    return written;
}

const LFILE_EXISTS = 0x04;   // level_info[].flags (dungeon.h): the level is kept in its level file

// The judge stops a session whose export takes more than 10 seconds, where a refused export fails
// only that export (FIELDS.md section 0): a game keeping so many levels that reading them takes
// longer than this is refused.
const LEVELS_BUDGET_MS = 6000;

/**
 * The levels other than the hero's, from their level files in ascending ledger order (FIELDS.md
 * 10.3): each one's part, its timers, its lights' refs and its used-up unpaid objects (ids and
 * records) for the global part. Each level is
 * loaded as getlev() loads it on a level change, with the hero's level set to it (its stairs and
 * traps keep their destinations relative to it) and the clock at the move it was left (its times
 * are kept relative to that, and the record writes them as of then: FIELDS.md 9.7). Then the
 * engine is put back as it was (an undo capture, js/phase2/undo/state.js): an export changes nothing.
 */
async function otherLevels(state, directory, enter) {
    const here = ledger_no(u.uz);
    const ledgers = Array.from({ length: maxLedger() }, (_, i) => i + 1).filter((ledger) => ledger !== here && svl.level_info[ledger].flags & LFILE_EXISTS);
    if (!ledgers.length) return [];
    const deadline = performance.now() + LEVELS_BUDGET_MS;
    const engine = new EngineState();
    const point = engine.capture();
    try {
        program_state.restoring = REST.LEVELS;   // getlev(): no catching up with the time away
        setReadingKeptLevels(true);   // a Plane's bubbles as filed (c-patch 031)
        const levels = [];
        for (const ledger of ledgers) {
            if (performance.now() > deadline) throw new RangeError(`livesnap: reading the ${ledgers.length} kept levels takes too long (${levels.length} in ${LEVELS_BUDGET_MS} ms)`);
            await loadLevel(ledger, levelMoves[ledger]);
            const id = levelIdOf(u.uz);
            const entities = levelEntities();
            enter(id, entities);
            // its objects used up unpaid are global, each on its shopkeeper's bill (FIELDS.md 10.2)
            const bills = objectsOf(gb.billobjs);
            bills.forEach((obj) => directory.add(obj, 'global'));
            const global = new ExportContext(directory, 'global');
            levels.push({
                id, part: levelPart(state, directory, { [id]: entities }), timers: timerRecords(global), lights: lights(global).map(lightRef),
                billObjects: chain(gb.billobjs, 'nobj').map((obj) => global.idOf(obj)), billRecords: objectRecords(bills, global),
            });
        }
        return levels;
    } finally {
        setReadingKeptLevels(false);
        engine.restore(point);
    }
}

/**
 * Lets go of the level in the engine (as cmd.c does to discard one) and loads level `ledger` from
 * its file in its place, the clock at `moves`.
 */
async function loadLevel(ledger, moves) {
    const discard = await get_freeing_nhfile();
    await savelev(discard, ledger_no(u.uz));
    await close_nhfile(discard);
    gt.timer_base = null;   // what remains are the global timers and lights, which the live game writes
    gl.light_base = null;
    Object.assign(u.uz, levelOfLedger(ledger));
    svm.moves = moves;
    const whynot = new Int8Array(256);
    const nhfp = await open_levelfile(ledger, new Ptr(whynot, 0));
    if (!nhfp) throw new Error(`livesnap: no level file for level ${ledger}: ${cstrToText(new Ptr(whynot, 0))}`);
    await getlev(nhfp, 0, ledger);
    await close_nhfile(nhfp);
    // a kept level's region capacity is its live region count (FIELDS.md regionAllocationCapacity):
    // rest_regions() sizes the table by the regions in the file, then drops those that ran out on
    // the turn the level was left
    gm.max_regions = svn.n_regions;
    // the level's timers and lights in their file's order, the batches a record keeps (FIELDS.md
    // 10.3): restore_light_sources() put each light first, and restore_timers() each timer ahead of
    // those with its deadline (insert_timer(); the file's batch is in deadline order)
    gl.light_base = linked(chain(gl.light_base, 'next').reverse());
    const timers = chain(gt.timer_base, 'next');
    const filed = [];
    for (let start = 0, end; start < timers.length; start = end) {
        for (end = start + 1; end < timers.length && timers[end].timeout === timers[start].timeout;) end++;
        filed.push(...timers.slice(start, end).reverse());
    }
    gt.timer_base = linked(filed);
}

/** Links `records` by `next` in their order; the first. */
function linked(records) {
    records.forEach((record, i) => { record.next = records[i + 1] ?? null; });
    return records[0] ?? null;
}


// ---- HistoryState (FIELDS.md 12.2): the tty message window's ring, the top line, the game log ----
const GAME_LOG_ATTRIBUTES = ['wish', 'achievement', 'unique monster', 'divine gift', 'life saving', 'conduct', 'artifact',
    'genocide', 'killed pet', 'alignment', 'ascension dump', 'game dump', 'minor achievement', 'spoiler', 'dump only', 'debug'];

/** The messages of tty's history ring (wins[WIN_MESSAGE].data), from the next write on: oldest first. */
function ringMessages() {
    const cw = wins[$G.WIN_MESSAGE];
    const messages = [];
    for (let i = 0; i < cw.rows; i++) {
        const slot = (cw.maxrow + i) % cw.rows;
        const text = cw.data.get(slot);
        if (text && text.get(0)) messages.push(messageEntry(cstrToText(text), lineMoves.slots[slot]));
    }
    return { messages, oldestAtNextWrite: !!(cw.data.get(cw.maxrow) && cw.data.get(cw.maxrow).get(0)) };
}

/** MessageEntry (FIELDS.md 12.2): a line's text and the move it began at, when it has one. */
const messageEntry = (text, move) => (move == null ? { text } : { text, move: String(move) });

/** zap.c's ring of wishes, oldest first: from the next write on, its empty slots skipped. */
function wishHistory() {
    const ring = staticValue('zap', 'wish_history');
    const next = staticValue('zap', 'wish_history_idx');
    return Array.from(ring, (_, i) => ring[(next + i) % ring.length]).filter(Boolean).map((text) => cstrToText(text));
}

function historyState(homes) {
    const { messages, oldestAtNextWrite } = ringMessages();
    const pending = cstrToText(new Ptr(gt.toplines, 0));
    const log = chain(gg.gamelog, 'next').map((line) => ({
        move: String(line.turn), text: cstrToText(line.text),
        attributes: GAME_LOG_ATTRIBUTES.filter((_, bit) => line.flags & (1 << bit)),
    }));
    return elide('historyState', {
        messages,
        pendingMessage: pending ? messageEntry(pending, lineMoves.top) : null,
        oldestAtNextWrite,
        repeatSuppressionMessage: cstrToText(new Ptr(gp.prevmsg, 0)),
        // the PLNMSG_ kind of the last message (flag.h), whose values the schema lists in C order
        lastMessageKind: enumValues('historyState', 'lastMessageKind')[iflags.last_msg],
        gameLog: log,
        wishHistory: wishHistory(),
        // whether the version's text has been put together (nhlua.c get_lua_version(), once a game)
        versionInformationInitialized: gl.lua_ver[0] !== 0,
        ...new ExportContext(null, 'global').toWire(HISTORY_FACTS, homes),
    });
}

// ---- the presentation part (FIELDS.md "Presentation and the top line", "Drawn glyphs") ----
const TOPLINE_EMPTY = 0, TOPLINE_NEED_MORE = 1;
/** `screen`'s message window: its rows 0 to the window's cury, trailing blanks dropped. */
function messageWindow(screen) {
    const cw = wins[$G.WIN_MESSAGE];
    const toplin = $G.ttyDisplay.toplin;
    const rows = toplin === TOPLINE_EMPTY ? [] : screen.cells.slice(0, cw.cury + 1).map((row) => row.map((c) => c.ch).join('').trimEnd());
    const pending = cstrToText(new Ptr(gt.toplines, 0));
    return {
        currentMessages: rows.length ? [rows.join('\n')] : [],
        requiresAcknowledgement: toplin === TOPLINE_NEED_MORE,
        stagedMessages: pending ? [pending] : [],
    };
}

/** Every map square whose drawn glyph (gg.gbuf) is not its remembered one, row by row. */
/**
 * The turn the status line's time field shows when it is not the current one: moveloop() leaves it
 * a turn behind after the last step of a run (allmain.c), until the next status update.
 */
function statusTimeShown() {
    const shown = gb.blstats[gn.now_or_before_idx][BL.TIME].a.a_long;
    return flags.time && shown !== svm.moves ? String(shown) : null;
}

function drawnGlyphs() {
    const drawn = [];
    for (let y = 0; y < ROWS_Y; y++) {
        for (let x = 1; x < COLUMNS_X; x++) {
            const glyph = gg.gbuf[y][x].glyphinfo.glyph;
            if (glyph !== svl.level.locations[x][y].glyph) drawn.push({ x, y, glyph: glyphRecord(glyph) });
        }
    }
    return drawn;
}

async function presentationPart(screen, cx, homes) {
    return elide('presentationDocument', {
        format: 'nethack-livesnap-presentation-1', schemaVersion: 1, partId: 'presentation',
        terminal: { columns: 80, rows: 24 },
        messageWindow: messageWindow(screen),
        mapWindow: cx.toWire(MAP_WINDOW, homes),
        displayOptions: { ...cx.toWire(DISPLAY_OPTIONS, homes), statusHighlightRules: await statusHighlightRules() },
        drawnGlyphs: drawnGlyphs(),
        statusTimeShown: statusTimeShown(),
    });
}

// ---- the record (FIELDS.md section 0) ----
/** The exported launch config: never historyLimit; jsModules only while a module is enabled. */
function exportedConfig(config, enabledModules) {
    const out = { seed: config.seed, datetime: config.datetime, tzOffset: config.tzOffset ?? 0, nethackrc: config.nethackrc };
    if (config.unix_username !== undefined) out.unix_username = config.unix_username;
    if (config.configfile_path !== undefined) out.configfile_path = config.configfile_path;
    const modules = (config.jsModules ?? []).filter((m) => enabledModules.includes(m.id));
    if (modules.length) out.jsModules = modules;
    return out;
}

/** The Livesnap record of `game` (a Game standing at a command boundary), as far as it is written. */
export async function exportRecord(game) {
    const state = game.livesnap;
    const level = levelIdOf(u.uz);
    const written = await parts(state);
    written.global.history = historyState(engineHomes(state));
    const enabledModules = (written.global.extensions[MODULES]?.modules ?? []).map((m) => m.id);
    written.presentation = await presentationPart(game.screen, new ExportContext(null, 'presentation'), engineHomes(state));
    // every level part, by level id (the judge sorts them so)
    const levels = Object.keys(written).filter((id) => id.startsWith('level:')).sort()
        .map((id) => ({ levelId: id, part: { partId: id, format: 'nethack-livesnap-level-1' }, roomOrder: written[id].roomOrder ?? [] }));
    return {
        format: 'mazes-phase2-session-3',
        config: exportedConfig(game.config, enabledModules),
        settings: { historyEnabled: !!iflags.undo },
        game: {
            format: 'nethack-livesnap-bundle-1', schemaVersion: 1,
            manifest: {
                format: 'nethack-livesnap-manifest-1', schemaVersion: 1, profile: 'continuous', ruleset: RULESET,
                gameId: state.gameId, generation: '1',
                checkpoint: { kind: 'top-level-command-boundary', moves: String(svm.moves), inputSequence: String(svm.moves), turnSequence: String(svm.moves) },
                currentLevel: level,
                global: { partId: 'global', format: 'nethack-livesnap-global-1' },
                levels,
                presentation: { partId: 'presentation', format: 'nethack-livesnap-presentation-1' },
                // FIELDS.md 4.1.1: each extension the parts carry, sorted
                requirements: [MODULES, MAP_DESCRIPTIONS].filter((name) => Object.values(written).some((part) => part.extensions?.[name])).sort(),
                extensions: {},
            },
            parts: written,
        },
    };
}
