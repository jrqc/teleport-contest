// js/adapter/livesnap/import.js: importLivesnap()'s engine side (phase2/state/FIELDS.md,
// derivations.json): the game of a Livesnap record, made as restore.c's dorecover() makes a
// saved game, with the record in place of the save file. main() calls it through
// p2_import_game() (c-patch 025) where it would look for a save file.
//
// The steps keep dorecover()'s order:
//   1. the dungeon: a level id is a ledger number, which the dungeons define;
//   2. the global records, as restgamestate() reads them: the player and the flags, then
//      role_init(), then the hero, the entities and what the hero knows;
//   3. every level but the current one, each written to its level file (restlevelfile());
//   4. the current level (getlev());
//   5. dorecover()'s tail: the display state derived from the game, docrt(), and the
//      presentation part's message window and drawn glyphs;
//   6. last, the PRNG streams. What the steps above drew (role_init(), loading a Lua script)
//      is undone, and the import's observation logs no call (Game drops the log).
// Each record is written by its field table (fields/), the table the export reads. This module
// makes the engine records the tables write into and links them: the derivations
// "ownership-links", "ordered-chains", "level-occupancy-indexes" and "room-links".
import * as $T from '../../nh/types.js';
import * as $c from '../../crt/index.js';
// the engine: its state, its constants, and the functions a restore calls
import { u, urealtime, flags, level_status, gb, ge, gf, gg, gi, gl, gm, gn, gp, gr, gs, gt, gu, gv, gy, iflags, svb, svc, svd, sve, svi, svk, svl, svm, svn, svo, svq, svr, svs, svt, svx, svy, program_state } from '../../nh/decl.js';
import { $G } from '../../nh/globals.js';
import { objects } from '../../nh/objects.js';
import { mons } from '../../nh/monst.js';
import { BUFSZ, COLNO, MAXNROFROOMS, NHL_SB, ROWNO } from '../../nh/global.h.js';
import { MAXOCLASSES, NUM_OBJECTS } from '../../nh/objclass.h.js';
import { REST, WRITING, FREEING, SYM_OFF_X } from '../../nh/hack.h.js';
import { ROGUESET, SYM } from '../../nh/sym.h.js';
import { W } from '../../nh/prop.h.js';
import { G_NOCORPSE } from '../../nh/monflag.h.js';
import { NON_PM } from '../../nh/permonst.h.js';
import { GEM_CLASS, S, WEAPON_CLASS } from '../../nh/defsym.h.js';
import { BOULDER } from '../../nh/objects.h.js';
import { MAX_TYPE } from '../../nh/rm.h.js';
import { text_states } from '../../nh/engrave.h.js';
import { gm_levelchange } from '../../nh/display.h.js';
import { alloc, dupstr } from '../../nh/alloc.js';
import { setnotworn } from '../../nh/worn.js';
import { is_mines_prize, is_soko_prize, is_weptool, newobj } from '../../nh/obj.macros.js';
import { newmonst } from '../../nh/monst.macros.js';
import { newtrap } from '../../nh/trap.macros.js';
import { newengr } from '../../nh/engrave.macros.js';
import { create_region } from '../../nh/region.js';
import { place_wsegs } from '../../nh/worm.js';
import { role_init } from '../../nh/role.js';
import { set_uasmon } from '../../nh/polyself.js';
import { init_oclass_probs } from '../../nh/o_init.js';
import { init_artifacts } from '../../nh/artifact.js';
import { adj_erinys } from '../../nh/mon.js';
import { place_monster } from '../../nh/steed.js';
import { gamelog_add } from '../../nh/pline.js';
import { getnow } from '../../nh/calendar.js';
import { get_lua_version, l_nhcore_init, nhl_init, nhl_loadlua } from '../../nh/nhlua.js';
import { docrt, reset_glyphmap, show_glyph, flush_screen } from '../../nh/display.js';
import { max_rank_sz, timebot } from '../../nh/botl.js';
import { registerCallbacks, setHungerWarningCompleted, setTutorialTransitionAvailable } from './fields/script.js';
import { vision_recalc, vision_reset } from '../../nh/vision.js';
import { classify_terrain } from '../../nh/hack.js';
import { reset_commands } from '../../nh/cmd.js';
import { clear_level_structures } from '../../nh/mklev.js';
import { savelev } from '../../nh/save.js';
import { close_nhfile, create_levelfile, set_savefile_name } from '../../nh/files.js';
import { bufon } from '../../nh/sfstruct.js';
import { clear_nhwindow, cliparound, putmsghistory } from '../../nh/winprocs.macros.js';
import { wins } from '../../nh/wintty.js';
import { addtopl, remember_topl } from '../../nh/topl.js';
import { Is_airlevel, Is_rogue_level, Is_waterlevel } from '../../nh/dungeon.macros.js';
import { assign_graphics } from '../../nh/symbols.js';
// the record: its schema and the field tables that write it into the engine
import { ImportContext, cText } from './context.js';
import { engineGlobals } from './engine-globals.js';
import { enumValues, withDefaults } from './schema.js';
import { enumeration } from './ruleset.js';
import { COMMAND_CONTEXT } from './fields/command.js';
import { staticValue, setStatic } from './fields/engine.js';
import { GAME_LOG_ATTRIBUTES, HISTORY_FACTS } from './fields/history.js';
import { linked } from './lists.js';
import { ledgerOf, roomIndex, setLevel } from './fields/ids.js';
import { recordGlyph } from './fields/glyphs.js';
import { int64 } from './fields/convert.js';
import { GAMEPLAY_FLAGS, IDENTITY, PLAYER, RNG, TIME } from './fields/global.js';
import { HERO } from './fields/hero.js';
import { objectTable } from './fields/object.js';
import { LONG_WORM, MONSTER } from './fields/monster.js';
import { LIGHT_SOURCE, TIMER } from './fields/scheduler.js';
import { RECTANGLE, REGION } from './fields/region.js';
import { newChain } from './fields/convert.js';
import { LEVEL, ROOM, STAIRWAY, ENGRAVING, trapTable, CEMETERY_ENTRY, SHOP_DAMAGE, EXCLUSION_ZONE } from './fields/level.js';
import { ANCHORS, BRANCH, DUNGEON, DUNGEON_ROLES, SPECIAL_LEVEL, VISITED } from './fields/dungeon.js';
import { setThemedRoomsOrder } from './fields/lua.js';
import { MAP_DESCRIPTIONS, MODULES, importDescriptions, importModules } from './fields/modules.js';
import { lineMoves } from './messagemoves.js';
import { DISPLAY_OPTIONS, MAP_WINDOW, setStatusHighlightRules } from './fields/presentation.js';
import { APPEARANCE_DEFINITION, ARTIFACT_STATE, DELAYED_KILLER, EGG_BIT, IMMEDIATE_KILLER, LEVEL_MEMORY, MONSTER_VITALITY, OBJECT_DEFINITION, OBJECT_KNOWLEDGE, QUEST, setRemainingOracles } from './fields/knowledge.js';

const POINTER_SIZE = 8;   // sizeof a C pointer (LP64, as the recorder's build)

/** A zeroed engine record of type T, allocated as the C code allocates it (alloc.c). */
const newRecord = async (T) => $c.asRec(await alloc(T.$size), T, T.$size);

/** The record's parts with their defaults filled in (FIELDS.md section 0: a reader expands). */
function partsWithDefaults(game) {
    const kind = (id) => (id === 'global' ? 'globalDocument' : id === 'presentation' ? 'presentationDocument' : 'levelDocument');
    return Object.fromEntries(Object.entries(game.parts).map(([id, part]) => [id, withDefaults(kind(id), part)]));
}

// ---- the import ----

// The extensions FIELDS.md registers for the core game: the object table reads a saddle's former
// carrier; a mail scroll's command is inert text, never run (FIELDS.md "OMAILCMD")
const CORE_EXTENSIONS = new Set(['org.nethack.saddle-carrier-history', 'org.nethack.mail-response-command', MODULES, MAP_DESCRIPTIONS]);

/** Refuses any other extension data in the record: not read yet. */
function refuseExtensions(value, path = '') {
    if (value === null || typeof value !== 'object') return;
    for (const [key, item] of Object.entries(value)) {
        const unread = key === 'extensions' && item ? Object.keys(item).filter((name) => !CORE_EXTENSIONS.has(name)) : [];
        if (unread.length) throw new RangeError(`livesnap: the extension data at ${path}/extensions (${unread}) is not read yet`);
        refuseExtensions(item, `${path}/${key}`);
    }
}

/**
 * Fills the engine with the game of Livesnap record `record` (main(), before moveloop()), in the
 * steps of this file's header. `state` is the Livesnap session's own (state.js): its game id, seed
 * and Lua stream are the record's.
 */
export async function importGame(record, state) {
    refuseExtensions(record.game);
    // the modules first, as a restore loads a save's (c-patch 024): their types are keys of the parts
    await importModules(record.game.parts.global.extensions?.[MODULES]);
    const parts = partsWithDefaults(record.game);
    const current = record.game.manifest.currentLevel;
    const levels = Object.keys(parts).filter((id) => id.startsWith('level:'));
    for (const id of levels) importDescriptions(ledgerOf(id), parts[id].extensions[MAP_DESCRIPTIONS]);
    const globals = engineGlobals(state);
    const cx = new ImportContext(new Map(), 'global');

    program_state.restoring = REST.GSTATE;
    const attachLevelLists = await importGlobalPart(parts, levels, current, globals, cx);
    program_state.restoring = REST.LEVELS;
    await importKeptLevels(parts, levels.filter((id) => id !== current), globals, cx, attachLevelLists);
    program_state.restoring = REST.CURRENT_LEVEL;
    await importLevel(parts[current], globals, cx.in(current), LEVEL);
    attachLevelLists(current);
    await finishRestore();
    await drawRestoredGame(parts.presentation, globals, cx.in('presentation'));
    // last, the PRNG streams: whatever the steps above drew is undone
    await cx.fromWire(RNG, parts.global.rng, globals);
}

/**
 * Steps 1 and 2: the dungeon, the game's Lua state, every part's entities, and the global records.
 * Returns attachLevelLists(id), which puts level `id`'s timers, light sources and used-up unpaid
 * objects into the engine's lists (gt.timer_base, gl.light_base, gb.billobjs) while it is loaded.
 */
async function importGlobalPart(parts, levels, current, globals, cx) {
    const global = parts.global;
    const dnumOf = await importDungeon(global.dungeon, cx);
    await l_nhcore_init();   // the game's Lua state (allmain.c newgame(), nhlua.c restore_luadata())
    await importThemedRooms(global.dungeon, dnumOf);
    await importScriptState(global.scriptState, global.tutorial);
    for (const id of ['global', ...levels]) await makeEntities(parts[id], cx);
    for (const id of ['global', ...levels]) {
        await fillEntities(parts[id], cx.in(id));
        linkOwners(parts[id], cx);
    }
    await importGlobal(global, globals, cx);
    // the Mines' End and Sokoban prizes keep nomerge until the hero picks them up (sp_lev.c
    // create_object(), invent.c); FIELDS.md 7.x: a reader derives it from the prize's identity
    for (const [key, obj] of cx.entities) if (key.startsWith('objects/') && (is_mines_prize(obj) || is_soko_prize(obj))) obj.nomerge = 1;
    const timerQueue = await importTimers(global, current, cx);
    const lightChain = await importLights(global, parts, current, cx);
    // the used-up unpaid objects, in batches by the level of the shopkeeper who bills them (FIELDS.md 10.2)
    const bills = billBatches(global, levels);
    return (id) => {
        gt.timer_base = timerQueue(id);
        gl.light_base = lightChain(id);
        gb.billobjs = cx.chain(bills(id));
    };
}

/**
 * Step 3: each kept level, written to its level file as when it was left: with the hero's level set
 * to it (its stairs and traps keep their destinations relative to it) and the clock at its last
 * active move (its regions' times are read as of then, and its pets' times are kept relative to it),
 * as the export reads it (export.js keptLevelParts()).
 */
async function importKeptLevels(parts, kept, globals, cx, attachLevelLists) {
    const [heroLevel, moves] = [{ dnum: u.uz.dnum, dlevel: u.uz.dlevel }, svm.moves];
    for (const id of kept) {
        await setLevel(u.uz, id);
        svm.moves = Number(parts[id].lastActiveMove);
        await importLevel(parts[id], globals, cx.in(id), OTHER_LEVEL);
        attachLevelLists(id);
        await saveLevelFile(ledgerOf(id));
    }
    Object.assign(u.uz, heroLevel);
    svm.moves = moves;
}

/** Step 5, first half: the tail of restore.c's dorecover(), the engine state that follows from the restored game. */
async function finishRestore() {
    await init_oclass_probs();
    adj_erinys(u.ualign.abuse);
    if (Is_rogue_level(u.uz)) assign_graphics(ROGUESET);
    reset_glyphmap(gm_levelchange);
    max_rank_sz();
    iflags.terrain_typ = MAX_TYPE;   // the status's terrain cache, reset as on arrival (do.c u_on_newpos())
    if (flags.terrainstatus) classify_terrain();
    vision_reset();
    gv.vision_full_recalc = 1;
    program_state.restoring = 0;
    program_state.something_worth_saving = 1;
    await set_savefile_name(1);   // as unixmain.c names it before a restore
    program_state.beyond_savefile_load = 1;
}

/** What a record without a presentation part shows after the import: no messages, and the map as docrt() draws it. */
const noPresentation = () => withDefaults('presentationDocument', { format: 'nethack-livesnap-presentation-1', schemaVersion: 1, partId: 'presentation', terminal: { columns: 80, rows: 24 }, messageWindow: {} });

/**
 * Step 5, second half: the presentation's options, then the screen as dorecover() draws it
 * (docrt()), then the presentation part's message window and drawn glyphs over it. A record
 * without the part (FIELDS.md: its presence is O) keeps the options its nethackrc set, as a C
 * restore does.
 */
async function drawRestoredGame(presentation, globals, cx) {
    if (presentation) {
        await cx.fromWire(MAP_WINDOW, presentation.mapWindow, globals);
        await cx.fromWire(DISPLAY_OPTIONS, presentation.displayOptions, globals);
        await setStatusHighlightRules(presentation.displayOptions.statusHighlightRules);
    }
    // restore.c calls reglyph_darkroom() here, which rewrites the remembered dark-room and corridor
    // glyphs for the options a restored game starts with; the record holds them as they were, so only
    // its last step: the symbol a remembered dark room shows (display.c)
    gs.showsyms[S.darkroom] = flags.dark_room && iflags.wc_color ? gs.showsyms[S.room] : gs.showsyms[SYM.NOTHING + SYM_OFF_X];
    await cliparound()(u.ux, u.uy);
    // docrt() shuts vision down and maps every square in sight anew, which can rewrite what the hero
    // remembers there (a lit floor remembered as dark, as a square left out of sight and seen again
    // without being redrawn keeps it, is mapped as lit floor): the record's remembered glyphs are
    // put back after it, so the drawn map (importPresentation()) and the next export are the exporter's
    const remembered = Array.from({ length: COLNO }, (_, x) => Array.from({ length: ROWNO }, (_, y) => svl.level.locations[x][y].glyph));
    await docrt();
    // docrt() leaves vision alone while the hero is engulfed (display.c): it is recalculated now, as
    // the turn that engulfed the hero did, and not after the first command (allmain.c skips it while
    // the hero runs, context.mv)
    if (gv.vision_full_recalc) await vision_recalc(0);
    remembered.forEach((column, x) => column.forEach((glyph, y) => { svl.level.locations[x][y].glyph = glyph; }));
    await clear_nhwindow()($G.WIN_MESSAGE);
    await importPresentation(presentation ?? noPresentation());
}

// ---- 1. the dungeon (FIELDS.md 11.1; dungeon.c's restore_dungeon()) ----
async function importDungeon(wire, cx) {
    // the dungeons by dnum: dnum order is ledger order (init_dungeons() numbers ledgers in turn)
    const dungeons = Object.entries(wire.dungeons).sort(([, a], [, b]) => a.ledgerStart - b.ledgerStart);
    svn.n_dgns = dungeons.length;
    const dnumOf = new Map(dungeons.map(([key], dnum) => [key, dnum]));
    for (const [dnum, [, dungeon]] of dungeons.entries()) await cx.fromWire(DUNGEON, dungeon, svd.dungeons[dnum]);

    const branches = [];
    for (const id of wire.branchOrder) {
        const branch = await newRecord($T.branch);
        branch.id = Number(id.slice('branch:'.length));
        await cx.fromWire(BRANCH, wire.branches[id], branch);
        branches.push(branch);
    }
    svb.branches = linked(branches, 'next');
    const specials = [];
    for (const id of wire.specialLevelOrder) {
        const special = await newRecord($T.s_level);
        await cx.fromWire(SPECIAL_LEVEL, wire.specialLevels[id], special);
        specials.push(special);
    }
    svs.sp_levchn = linked(specials, 'next');

    for (const generated of Object.values(wire.generatedLevels)) {
        if (generated.visited) svl.level_info[ledgerOf(generated.level)].flags |= VISITED;
    }
    const topology = svd.dungeon_topology;
    for (const [name, field] of Object.entries(DUNGEON_ROLES)) topology[field] = wire[name] === null ? -1 : dnumOf.get(wire[name]);
    for (const [name, field] of Object.entries(ANCHORS)) {
        if (wire.levelAnchors[name] === null) Object.assign(topology[field], { dnum: 0, dlevel: 0 });
        else await setLevel(topology[field], wire.levelAnchors[name]);
    }
    setStatic('mkmaze', 'movebubbles$up', wire.planeBubbleTraversal === 'forward' ? 1 : 0);
    [svi.inv_pos.x, svi.inv_pos.y] = wire.invocationPosition ?? [0, 0];
    return dnumOf;
}

/**
 * A new Lua state with script `file` (a C string) loaded, null if it fails: the sandbox mklev.c's
 * makerooms() and questpgr.c's com_pager_core() give theirs (safe libraries, 1 MiB of memory,
 * 1 Mi instructions per call).
 */
async function loadLuaScript(file) {
    const sandbox = Object.assign(new $T.nhl_sandbox_info(), { flags: NHL_SB.SAFE, memlimit: 1 << 20, steps: 0, perpcall: 1 << 20 });
    const L = await nhl_init(sandbox);
    return L && await nhl_loadlua(L, new $c.Ptr(file, 0)) ? L : null;
}

/** The themed-room scripts the record's dungeons had loaded (mklev.c's makerooms() loads one per dungeon), in their alignment order. */
async function importThemedRooms(wire, dnumOf) {
    for (const [key, dungeon] of Object.entries(wire.dungeons)) {
        if (dungeon.themedRoomsAlignmentOrder === null) continue;
        const dnum = dnumOf.get(key);
        const L = await loadLuaScript(svd.dungeons[dnum].themerms);
        if (!L) throw new Error(`livesnap: the themed rooms of ${key} did not load`);
        gl.luathemes[dnum] = L;
        await setThemedRoomsOrder(dnum, dungeon.themedRoomsAlignmentOrder);
    }
}

/**
 * ScriptState (FIELDS.md 11.5) and TutorialState (11.6): the tutorial's callbacks, hooks and event,
 * and the quest text's Lua state if the game had loaded it (questpgr.c com_pager_core()).
 */
async function importScriptState(script, tutorial) {
    await registerCallbacks(script.data.callbacks);
    setTutorialTransitionAvailable(script.data.tutorialTransitionAvailable);
    await setHungerWarningCompleted(tutorial.hungerWarningCompleted);
    if (!script.data.questTextLoaded) return;
    const L = await loadLuaScript(cText('quest.lua'));
    if (!L) throw new Error('livesnap: quest.lua did not load');
    setStatic('questpgr', 'questlua', L);
}

/**
 * corpsenm as mkobj.c's mksobj() leaves it where no wire field writes it: NON_PM, but 0 on gems (its
 * "LOADSTONE hack") and on boulders (next_boulder, neutral at a checkpoint). The type's fields, then
 * Object.unmodeledState, write over it.
 */
const startingCorpsenm = (otyp) => (objects[otyp].oc_class === GEM_CLASS || otyp === BOULDER ? 0 : NON_PM);

// ---- 2. the entities: every part's monsters and objects, then their records ----
/** Fresh engine records for the monsters and objects of `part`, registered in cx.entities. */
async function makeEntities(part, cx) {
    for (const id of Object.keys(part.entities.objects ?? {})) cx.entities.set(`objects/${id}`, await newobj());
    for (const id of Object.keys(part.entities.monsters ?? {})) cx.entities.set(`monsters/${id}`, await newmonst());
}

/** Writes the monster and object records of `part` into their engine records. */
async function fillEntities(part, cx) {
    for (const [id, wire] of Object.entries(part.entities.objects ?? {})) {
        const obj = cx.find('objects', id);
        const otyp = enumeration('object').valueOf(wire.type);
        obj.corpsenm = startingCorpsenm(otyp);
        await cx.fromWire(objectTable(otyp), wire, obj);
        obj.oclass = objects[obj.otyp].oc_class;   // object-class-from-type
    }
    for (const [id, wire] of Object.entries(part.entities.monsters ?? {})) {
        const mon = cx.find('monsters', id);
        await cx.fromWire(MONSTER, wire, mon);
        mon.data = mons[mon.mnum];   // monster-template-from-species
    }
}

/** The owners' chains (ownership-links): each monster's inventory, each container's contents. */
function linkOwners(part, cx) {
    for (const [id, wire] of Object.entries(part.entities.monsters ?? {})) {
        const mon = cx.find('monsters', id);
        mon.minvent = cx.chain(wire.inventory);
        for (let obj = mon.minvent; obj; obj = obj.nobj) obj.v.v_ocarry = mon;
    }
    for (const [id, wire] of Object.entries(part.entities.objects ?? {})) {
        const container = cx.find('objects', id);
        container.cobj = cx.chain(wire.contents);
        for (let obj = container.cobj; obj; obj = obj.nobj) obj.v.v_ocontainer = container;
    }
}

// ---- 3. the global records (restore.c's restgamestate()) ----
async function importGlobal(global, globals, cx) {
    // the player and the flags first: role_init() sets up the role from them, and draws the
    // quest leader's gender, which the quest record below then sets
    await cx.fromWire(PLAYER, global.player, globals);
    const layout = [iflags.num_pad, iflags.num_pad_mode];
    await cx.fromWire(GAMEPLAY_FLAGS, global.gameplayFlags, globals);
    // the command keys follow the direction keys, as the number_pad option sets them (options.c)
    if (iflags.num_pad !== layout[0] || iflags.num_pad_mode !== layout[1]) await reset_commands(0);
    await role_init();
    await cx.fromWire(PLAYER, global.player, globals);   // role_init() names the character after the role
    await cx.fromWire(IDENTITY, global.identity, globals);
    await cx.fromWire(TIME, global.time, globals);
    await cx.fromWire(COMMAND_CONTEXT, global.commandContext, globals);
    const warntype = svc.context.warntype;
    warntype.species = warntype.speciesidx >= 0 ? mons[warntype.speciesidx] : null;

    if (global.tutorial.suspension !== null) await importSuspension(global.tutorial.suspension, cx);
    await cx.fromWire(HERO, global.hero, u);
    gy.youmonst.cham = u.mcham;
    await set_uasmon();
    // worn.c setworn(): an item with no property of its own sets its slot bits in uprops[0], the
    // wielded slot's only for a weapon or a weapon-tool; the ball and chain (ball.c placebc()) too,
    // wherever they are
    const worn = [$G.uball, $G.uchain];
    for (let obj = gi.invent; obj; obj = obj.nobj) worn.push(obj);
    for (const obj of worn) {
        if (!obj?.owornmask || objects[obj.otyp].oc_oprop !== 0) continue;
        const wielded = obj.oclass === WEAPON_CLASS || is_weptool(obj) ? W.WEP : 0;
        u.uprops[0].extrinsic |= Number(obj.owornmask) & ~(W.SWAPWEP | W.QUIVER | (W.WEP & ~wielded));
    }
    urealtime.start_timing = urealtime.finish_time = getnow();   // restgamestate(): timing restarts at the load

    await importProgress(global.progress, cx);   // first: it resets each species's mvflags, where the knowledge keeps egg recognition
    await importKnowledge(global.knowledge, cx);
    await importOverlays(global.staticOverlays, cx);
    await importHistory(global.history, cx, globals);
    gm.migrating_objs = cx.chain(global.ordering.migratingObjects);
    gm.migrating_mons = linked(global.ordering.migratingMonsters.map((id) => cx.find('monsters', id)), 'nmon');
    gm.mydogs = linked(global.ordering.followersInTransit.map((id) => cx.find('monsters', id)), 'nmon');
}

/**
 * The timers (FIELDS.md 9.5), made in the scheduler's order (10.3); a function that links the
 * queue batch of a level: the live queue's (the global part's timers and the current level's),
 * or an inactive level's, which is the queue while that level's file is written (save.c
 * savelev() keeps a level's own timers with it).
 */
async function importTimers(global, current, cx) {
    const batches = new Map();
    for (const id of global.scheduler.timerQueue) {
        const wire = global.entities.timers[id];
        const timer = await newRecord($T.fe);
        await cx.fromWire(TIMER, wire, timer);
        const owner = wire.kind === 'level' ? wire.target.level : wire.target.$ref.split('#')[0] || 'global';
        const batch = owner === 'global' ? current : owner;
        batches.set(batch, [...(batches.get(batch) ?? []), timer]);
    }
    return (level) => linked(batches.get(level) ?? [], 'next');
}

/**
 * The light sources (FIELDS.md 9.4), made in the global order (10.2), each from its owning
 * part; a function that links a level's batch, as importTimers() does for timers.
 */
async function importLights(global, parts, current, cx) {
    const batches = new Map();
    for (const { $ref } of global.ordering.lightSources) {
        const [, owner, id] = /^(.*)#\/entities\/lightSources\/(.+)$/.exec($ref);
        const part = owner || 'global';
        const light = await newRecord($T.ls_t);
        await cx.in(part).fromWire(LIGHT_SOURCE, parts[part].entities.lightSources[id], light);
        const batch = part === 'global' ? current : part;
        batches.set(batch, [...(batches.get(batch) ?? []), light]);
    }
    return (level) => linked(batches.get(level) ?? [], 'next');
}

/** KnowledgeState (FIELDS.md 11.2): objects[]'s knowledge, the discoveries, the overview. */
/** disco[]: each class's discoveries in order from its bases[] slot (o_init.c discover_object()). */
function setDiscoveries(keys) {
    setObjectBases();
    svd.disco.fill(0);
    const next = Int32Array.from(svb.bases);
    for (const key of keys) {
        const otyp = enumeration('object').valueOf(key);
        svd.disco[next[objects[otyp].oc_class]++] = otyp;
    }
}

/** mvitals[]: a species's mvflags start with its static no-corpse flag (u_init.c), the record holds the rest. */
async function setVitality(vitality, cx) {
    mons.forEach((pm, i) => { if (svm.mvitals[i]) svm.mvitals[i].mvflags = pm.geno & G_NOCORPSE; });
    for (const [key, wire] of Object.entries(vitality)) await cx.fromWire(MONSTER_VITALITY, wire, svm.mvitals[enumeration('monster').valueOf(key)]);
}

/** Egg recognition, MV_KNOWS_EGG in mvitals[].mvflags: after setVitality(), which resets mvflags. */
function setEggKnowledge(eggs) {
    for (const [key, known] of Object.entries(eggs)) if (known) svm.mvitals[enumeration('monster').valueOf(key)].mvflags |= EGG_BIT;
}

/** A C copy of `size` bytes from `from` in fresh storage (nhlua.c: alloc(), then memcpy()). */
async function copyOf(from, size) {
    const copy = $c.asArr(await alloc(size), 'ptr');
    $c.memcpy(copy, from, size);
    return copy;
}

/**
 * TutorialSuspension (FIELDS.md 11.6): the game nh.gamestate() suspended as the hero entered the
 * tutorial. It is read into the live game by the live game's tables, then put away as nhlua.c's
 * nhl_gamestate() stores it: the inventory, its equipment taken off but each item keeping its worn
 * mask, becomes gmst_invent (in the record's order, which is that chain's), and u, disco[],
 * mvitals[] and the spells are copied into gmst_*. The live hero is then put back as it was, for
 * the record's own hero to be read over it; inventoryLetterCursor (gl.lastinvnr, which the store
 * resets as the tutorial starts) is the live game's, read with the command context.
 */
async function importSuspension(suspension, cx) {
    const live = await copyOf(u, $T.you.$size);
    await cx.fromWire(HERO, suspension.hero, u);   // with its inventory, equipment and spells
    setDiscoveries(suspension.objectDiscoveries);
    await setVitality(suspension.monsterVitality, cx);
    setEggKnowledge(suspension.eggKnowledge);
    gg.gmst_moves = Number(suspension.moves);
    for (let obj = gi.invent; obj; obj = obj.nobj) {
        const wornmask = obj.owornmask;
        await setnotworn(obj);
        obj.owornmask = wornmask;   // flag for later restore
    }
    [gg.gmst_invent, gi.invent] = [gi.invent, null];
    gg.gmst_ubak = await copyOf(u, $T.you.$size);
    gg.gmst_disco = await copyOf(new $c.Ptr([svd.disco], 0), svd.disco.length * svd.disco.BYTES_PER_ELEMENT);
    gg.gmst_mvitals = await copyOf(new $c.Ptr([svm.mvitals], 0), svm.mvitals.length * $T.mvitals.$size);
    $c.memcpy(gg.gmst_spl_book[0], svs.spl_book[0], svs.spl_book.length * $T.spell.$size);
    svs.spl_book.forEach((spell) => { spell.sp_id = 0; spell.sp_lev = 0; spell.sp_know = 0; });
    gg.gmst_stored = 1;
    $c.memcpy(u, live, $T.you.$size);
}

async function importKnowledge(knowledge, cx) {
    for (const [key, wire] of Object.entries(knowledge.objectTypeKnowledge)) await cx.fromWire(OBJECT_KNOWLEDGE, wire, objects[enumeration('object').valueOf(key)]);
    setDiscoveries(knowledge.objectDiscoveries);
    // the overview, in dungeon.c's init_mapseen() order: by dungeon, then by level
    const overview = Object.values(knowledge.levelOverview).map((wire) => ({ wire, ledger: ledgerOf(wire.level) }))
        .sort((a, b) => a.ledger - b.ledger);
    const records = [];
    for (const { wire } of overview) {
        const mapseen = await newRecord($T.mapseen);
        await setLevel(mapseen.lev, wire.level);
        await cx.fromWire(LEVEL_MEMORY, wire, mapseen);
        records.push(mapseen);
    }
    svm.mapseenchn = linked(records, 'next');
    setEggKnowledge(knowledge.eggKnowledge);
}

/** ProgressState (FIELDS.md 11.3): the quest, the artifacts, the species, the killers. */
async function importProgress(progress, cx) {
    await cx.fromWire(QUEST, progress.quest, svq.quest_status);
    init_artifacts();   // artifact.c: the role's fix-ups of the artifact table (hack_artifacts())
    const artiexist = staticValue('artifact', 'artiexist');
    for (const [key, wire] of Object.entries(progress.artifacts)) await cx.fromWire(ARTIFACT_STATE, wire, artiexist[enumeration('artifact').valueOf(key)]);
    const artidisco = staticValue('artifact', 'artidisco');
    artidisco.fill(0);
    progress.artifactDiscoveryOrder.forEach((key, i) => { artidisco[i] = enumeration('artifact').valueOf(key); });
    await setVitality(progress.monsterVitality, cx);
    await setRemainingOracles(progress.remainingOracles);
    svt.tune.fill(0);
    svt.tune.set(new TextEncoder().encode(progress.castleTune));
    const killer = svk.killer;
    if (progress.immediateKiller) await cx.fromWire(IMMEDIATE_KILLER, progress.immediateKiller, killer);
    // the delayed killers (end.c delayed_killer()), head first: each is linked in front of the next
    killer.next = null;
    for (const wire of progress.delayedKillers.toReversed()) {
        const delayed = await newRecord($T.kinfo);
        await cx.fromWire(DELAYED_KILLER, wire, delayed);
        delayed.next = killer.next;
        killer.next = delayed;
    }
}

/** StaticOverlays (FIELDS.md 11.4): the fruits and objects[]'s shuffled descriptions. */
async function importOverlays(overlays, cx) {
    const fruits = [];
    for (const { id, name } of overlays.fruits) {
        const fruit = await newRecord($T.fruit);
        fruit.fid = Number(id.slice('fruit:'.length));
        fruit.fname.set(new TextEncoder().encode(name));
        fruits.push(fruit);
    }
    gf.ffruit = linked(fruits, 'nextf');
    // ruleset-static-tables: each type's name is its own (o_init.c's init_objects()); a description may be shuffled
    for (let i = 0; i < NUM_OBJECTS; i++) objects[i].oc_name_idx = objects[i].oc_descr_idx = i;
    for (const [key, wire] of Object.entries(overlays.objectDefinitions)) await cx.fromWire(OBJECT_DEFINITION, wire, objects[enumeration('object').valueOf(key)]);
    for (const [key, wire] of Object.entries(overlays.appearanceDefinitions)) await cx.fromWire(APPEARANCE_DEFINITION, wire, objects[enumeration('objectAppearance').valueOf(key)]);
}

/**
 * bases[]: each class's first object type, as o_init.c's init_objects() finds them (past the
 * generic objects, one per class); the two entries past the classes, and any class with no
 * objects, start at the next class.
 */
function setObjectBases() {
    svb.bases.fill(0);
    for (let i = NUM_OBJECTS - 1; i >= MAXOCLASSES; i--) svb.bases[objects[i].oc_class] = i;
    svb.bases[MAXOCLASSES] = svb.bases[MAXOCLASSES + 1] = NUM_OBJECTS;
    for (let oclass = MAXOCLASSES - 1; oclass >= 0; oclass--) if (!svb.bases[oclass]) svb.bases[oclass] = svb.bases[oclass + 1];
}

/** HistoryState (FIELDS.md 12.2): the message history (through the window port), the game log. */
async function importHistory(history, cx, globals) {
    // The ring, in order from its next-write cursor (FIELDS.md 12.2). tty's putmsghistory() puts
    // each message in the top line, committing the one before to the ring; remember_topl() commits
    // the last. With oldestAtNextWrite and room to spare, the first entry is an insurance
    // checkpoint's copy of the top line, written at the cursor without advancing it.
    // Each line put there takes its move (c-patch 027 gives it none), which remember_topl() keeps.
    const put = async (entry) => {
        await putmsghistory()(new $c.Ptr(cText(entry.text), 0), 1);
        lineMoves.top = entry.move == null ? null : Number(entry.move);
    };
    const [first, ...rest] = history.messages;
    const insuranceCopy = history.oldestAtNextWrite && history.messages.length < wins[$G.WIN_MESSAGE].rows;
    for (const entry of insuranceCopy ? rest : history.messages) await put(entry);
    await remember_topl();
    if (insuranceCopy) {
        await put(first);
        program_state.in_checkpoint++;
        await remember_topl();
        program_state.in_checkpoint--;
        gt.toplines.fill(0);
    }
    if (history.pendingMessage) await put(history.pendingMessage);
    await putmsghistory()(null, 1);
    gp.prevmsg.fill(0);
    gp.prevmsg.set(new TextEncoder().encode(history.repeatSuppressionMessage).subarray(0, gp.prevmsg.length - 1));
    iflags.last_msg = enumValues('historyState', 'lastMessageKind').indexOf(history.lastMessageKind);
    for (const entry of history.gameLog) {
        const flags = entry.attributes.reduce((bits, name) => bits | (1 << GAME_LOG_ATTRIBUTES.indexOf(name)), 0);
        await gamelog_add(flags, Number(entry.move), new $c.Ptr(cText(entry.text), 0));
    }
    // zap.c's ring of wishes, oldest first from slot 0; the next wish goes after the newest
    const wishes = staticValue('zap', 'wish_history');
    for (const [i, text] of history.wishHistory.entries()) wishes[i] = await dupstr(new $c.Ptr(cText(text), 0));
    setStatic('zap', 'wish_history_idx', history.wishHistory.length % wishes.length);
    if (history.versionInformationInitialized) get_lua_version();
    await cx.fromWire(HISTORY_FACTS, history, globals);   // after the ring, whose next slot the recall offset counts from
}

// ---- 4. the levels (restore.c's getlev()) ----
// a level other than the current one keeps its last active move as its level file's timestamp,
// which savelev() writes from svo.omoves while levels are restored
const OTHER_LEVEL = { ...LEVEL, lastActiveMove: int64('svo.omoves') };

/** A region (FIELDS.md 9.7) made by create_region() from its rectangles, as create_gas_cloud() makes it, then filled by its table. */
async function newRegion(wire, cx) {
    const rects = $c.asRec(await alloc(wire.rectangles.length * $T.nhrect.$size), $T.nhrect, $T.nhrect.$size);
    for (const [i, rectangle] of wire.rectangles.entries()) await cx.fromWire(RECTANGLE, rectangle, $c.radd(rects, i));
    const region = await create_region(rects, wire.rectangles.length);
    $c.free(rects);
    await cx.fromWire(REGION, wire, region);
    return region;
}

/**
 * An engraving, its texts in the block after it as engrave.c's make_engr_at() lays them out:
 * each text slot holds the recoverable text, and the visible text is its suffix (9.2).
 */
async function newEngraving(wire, cx) {
    const stored = [wire.recoverableText ?? wire.actualText, wire.recoverableRememberedText ?? wire.rememberedText, wire.pristineText];
    const visible = [wire.actualText, wire.rememberedText, wire.pristineText];
    const smem = Math.max(...stored.map((text) => cText(text).length));
    const ep = await newengr(smem * text_states);
    $c.memset(ep, 0, smem * text_states + $T.engr.$size);
    const block = $c.recTail(ep).buf;
    stored.forEach((text, i) => {
        const bytes = cText(text);
        $c.strcpy(new $c.Ptr(block, i * smem), new $c.Ptr(bytes, 0));
        ep.engr_txt[i] = new $c.Ptr(block, i * smem + bytes.length - cText(visible[i]).length);
    });
    ep.engr_szeach = smem;
    ep.engr_alloc = smem * text_states;
    await cx.fromWire(ENGRAVING, wire, ep);
    return ep;
}

/**
 * WaterLevelState (FIELDS.md 9.10): the Plane's bubbles, linked both ways in their forward order, as
 * restore_waterlevel() reads them but without redrawing them (the map holds their cells), and the
 * file statics' frame around the bounds; the bubble the hero's next move may steer.
 */
async function importBubbles(water) {
    [svx.xmin, svx.xmax, svy.ymin, svy.ymax] = [water.bounds.lowX - 1, water.bounds.highX + 1, water.bounds.lowY - 1, water.bounds.highY + 1];
    const bubbles = [];
    for (const id of water.order) {
        const wire = water.bubbles[id];
        const b = await newRecord($T.bubble);
        [b.x, b.y] = wire.origin;
        [b.dx, b.dy] = [wire.velocity.dx, wire.velocity.dy];
        [wire.width, wire.height, ...wire.rows].forEach((byte, i) => { b.bm[i] = byte; });   // mk_bubble()'s bm[]
        b.prev = bubbles.at(-1) ?? null;
        bubbles.push(b);
    }
    svb.bbubbles = linked(bubbles, 'next');
    ge.ebubbles = bubbles.at(-1) ?? null;
    setStatic('mkmaze', 'hero_bubble', water.heroSteeringBubble === null ? null : bubbles[water.order.indexOf(water.heroSteeringBubble)]);
}

/** Fills the engine's level state from level part `part` by `table`. */
async function importLevel(part, globals, cx, table) {
    if (part.specialState.kind !== 'none') throw new RangeError(`livesnap: special level state '${part.specialState.kind}' is not a 5.0 kind`);
    if ((part.waterLevel !== null) !== !!(Is_waterlevel(u.uz) || Is_airlevel(u.uz))) throw new RangeError(`livesnap: ${part.levelId}: waterLevel is set on the Planes of Water and Air, and only there`);
    await clear_level_structures();
    if (part.waterLevel !== null) await importBubbles(part.waterLevel);   // a kept level's are written with its file, and freed
    await cx.fromWire(table, part, globals);   // the map, the flags, the arrival regions, the doors, the track
    // the region table's storage at its recorded capacity (region.c add_region() grows it by 10;
    // a record without one gets what a C load allocates, one slot per region)
    gm.max_regions = Math.max(gm.max_regions ?? 0, part.ordering.regions.length);
    if (gm.max_regions > 0) gr.regions = $c.asArr(await alloc(gm.max_regions * POINTER_SIZE), 'ptr');

    // the rooms, each in its slot: main rooms below MAXNROFROOMS + 1, subrooms from there
    let rooms = 0, subrooms = 0;
    for (const id of part.roomOrder) {
        const slot = roomIndex(id);
        await cx.fromWire(ROOM, part.rooms[id], svr.rooms[slot]);
        if (slot <= MAXNROFROOMS) rooms++; else subrooms++;
    }
    svn.nroom = rooms;
    gn.nsubroom = subrooms;
    svr.rooms[rooms].hx = -1;   // the ends of both lists (mkroom.c rest_rooms())
    svr.rooms[MAXNROFROOMS + 1 + subrooms].hx = -1;

    const stairs = [];
    for (const id of part.ordering.stairs) {
        const stair = await newRecord($T.stairway);
        await cx.fromWire(STAIRWAY, part.entities.stairs[id], stair);
        stairs.push(stair);
    }
    gs.stairs = linked(stairs, 'next');
    // the traps and engravings, each chain head first (8.4)
    const traps = [];
    for (const id of part.ordering.traps) {
        const wire = part.entities.traps[id];
        const trap = await newtrap();
        $c.memset(trap, 0, $T.trap.$size);   // as trap.c maketrap() makes one: no launch point, no level
        trap.launch.x = trap.launch.y = -1;
        trap.dst.dnum = trap.dst.dlevel = -1;
        await cx.fromWire(trapTable(enumeration('trap').valueOf(wire.type)), wire, trap);
        traps.push(trap);
    }
    gf.ftrap = linked(traps, 'ntrap');
    const engravings = [];
    for (const id of part.ordering.engravings) engravings.push(await newEngraving(part.entities.engravings[id], cx));
    $G.head_engr = linked(engravings, 'nxt_engr');
    // the regions (gas clouds), in table order; the recorded capacity holds them all
    svn.n_regions = 0;
    for (const id of part.ordering.regions) gr.regions.set(svn.n_regions++, await newRegion(part.entities.regions[id], cx));
    // the dead heroes, the shop damage awaiting repair, the exclusion zones: chains in record order
    svl.level.bonesinfo = await newChain($T.cemetery, CEMETERY_ENTRY, part.entities.cemetery, cx);
    svl.level.damagelist = await newChain($T.damage, SHOP_DAMAGE, part.entities.shopDamage, cx);
    sve.exclusion_zones = await newChain($T.exclusion_zone, EXCLUSION_ZONE, part.exclusions, cx);
    // the long worms' segments, by worm number (worm.c rest_worm())
    for (const id of part.ordering.worms) await cx.fromWire(LONG_WORM, part.entities.worms[id], cx.resolve(part.entities.worms[id].monster));

    // the chains (ordered-chains) and each cell's pile and monster (level-occupancy-indexes)
    const monsters = part.ordering.monsters.map((id) => cx.find('monsters', id));
    svl.level.monlist = linked(monsters, 'nmon');
    svl.level.objlist = cx.chain(part.ordering.floorObjects);
    svl.level.buriedobjlist = cx.chain(part.ordering.buriedObjects);
    for (const { at: [x, y], objects: ids } of part.ordering.piles) {
        const pile = ids.map((id) => cx.find('objects', id));
        pile.forEach((obj, i) => { obj.v.v_nexthere = pile[i + 1] ?? null; });
        svl.level.objects[x][y] = pile[0];
    }
    for (const mon of monsters) {
        const wire = part.entities.monsters[`monster:${mon.m_id}`];
        if (wire.placement !== 'floor' || mon === u.usteed) continue;
        await place_monster(mon, mon.mx, mon.my);
        if (mon.wormno) await place_wsegs(mon, null);   // as getlev() places a worm's tail
    }
    level_status.shkready = 1;   // restore.c getlev(): the level is ready
    level_status.ready = 1;
}

/**
 * GlobalOrdering.billObjects split by the level each one's shopkeeper belongs to (its $ref's
 * part), order kept: a function of the level id to its batch. A bill object whose shopkeeper is in
 * no level part is refused.
 */
function billBatches(global, levels) {
    const batches = new Map(levels.map((id) => [id, []]));
    for (const id of global.ordering.billObjects) {
        const placement = global.entities.objects[id]?.placement;
        const owner = placement?.kind === 'shop-bill' && placement.shopkeeper ? placement.shopkeeper.$ref.split('#')[0] : '';
        if (!batches.has(owner)) throw new RangeError(`livesnap: the bill object ${id} has no shopkeeper on a level of the record`);
        batches.get(owner).push(id);
    }
    return (level) => batches.get(level);
}

/** Writes the level in the engine's level state to the level file of ledger `ledger` and frees it (restore.c restlevelfile()). */
async function saveLevelFile(ledger) {
    const whynot = new Int8Array(BUFSZ);
    const nhfp = await create_levelfile(ledger, new $c.Ptr(whynot, 0));
    if (!nhfp) throw new Error(`livesnap: no level file for level ${ledger}: ${$c.cstrToText(whynot)}`);
    await bufon(nhfp.fd);
    nhfp.mode = WRITING | FREEING;
    await savelev(nhfp, ledger);
    await close_nhfile(nhfp);
}

// ---- 5. the presentation (FIELDS.md "Presentation and the top line", "Drawn glyphs") ----
const TOPLINE = { EMPTY: 0, NEED_MORE: 1, NON_EMPTY: 2 };

async function importPresentation(presentation) {
    // the message window: its text painted from row 0, the cursor then on the hero
    const window = presentation.messageWindow;
    const text = window.currentMessages.join('\n');
    const cw = wins[$G.WIN_MESSAGE];
    cw.curx = 0;
    cw.cury = 0;
    if (text) {
        const rows = text.split('\n');
        for (const [row, line] of rows.entries()) {
            cw.curx = 0;
            cw.cury = row;
            await addtopl(new $c.Ptr(cText(line), 0));
        }
        $G.ttyDisplay.toplin = window.requiresAcknowledgement ? TOPLINE.NEED_MORE : TOPLINE.NON_EMPTY;
    } else {
        $G.ttyDisplay.toplin = TOPLINE.EMPTY;
    }
    // the map: each square's drawn glyph, or else its remembered one
    if (presentation.drawnGlyphs !== null) {
        const drawn = new Map(presentation.drawnGlyphs.map(({ x, y, glyph }) => [`${x},${y}`, glyph]));
        for (let y = 0; y < ROWNO; y++) {
            for (let x = 1; x < COLNO; x++) {
                const entry = drawn.get(`${x},${y}`);
                const glyph = entry ? recordGlyph(entry) : svl.level.locations[x][y].glyph;
                if (gg.gbuf[y][x].glyphinfo.glyph !== glyph) await show_glyph(x, y, glyph);
            }
        }
    }
    await flush_screen(1);   // the status lines too (bot())
    // the status line's time when it lags the turn (moveloop() does not redraw it while the hero
    // runs): timebot() at that turn, the field redrawn even if unchanged; the next status update
    // compares against it
    if (presentation.statusTimeShown !== null) {
        const moves = svm.moves;
        svm.moves = Number(presentation.statusTimeShown);
        gu.update_all = 1;
        await timebot();
        gu.update_all = 0;
        svm.moves = moves;
        await flush_screen(1);
    }
}
