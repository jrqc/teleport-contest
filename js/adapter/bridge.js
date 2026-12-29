// js/adapter/bridge.js: the JavaScript side of include/p2.h, the functions the Phase 2 patch
// series (transpiler/c-patches/) calls from the C. The transpiled code reaches them as
// $c.<name>: js/crt/index.js re-exports this module.
//
// The engine is one process per session; the session that owns it installs its handlers
// in `host` (js/adapter/game.js) and puts the defaults back when it ends.
// a C string as text (UTF-8), or byte for byte (one character per byte: the rc file's option text)
import { cstrFromText, cstrInto, cstrToText, cstrToJs as cstrToBytes, lit as cstrFromBytes } from '../crt/mem.js';
import { NUM_OBJECTS } from '../nh/objclass.h.js';
import { POT_POLYMORPH, SPE_CANCELLATION, SPE_DRAIN_LIFE, SPE_EXTRA_HEALING, SPE_FORCE_BOLT, SPE_HEALING, SPE_KNOCK,
    SPE_LIGHT, SPE_POLYMORPH, SPE_SLEEP, SPE_SLOW_MONSTER, SPE_STONE_TO_FLESH, SPE_TELEPORT_AWAY, SPE_TURN_UNDEAD,
    SPE_WIZARD_LOCK, WAN_CANCELLATION, WAN_LIGHT, WAN_LOCKING, WAN_MAKE_INVISIBLE, WAN_OPENING, WAN_POLYMORPH,
    WAN_PROBING, WAN_SLEEP, WAN_SLOW_MONSTER, WAN_SPEED_MONSTER, WAN_STRIKING, WAN_TELEPORTATION,
    WAN_UNDEAD_TURNING } from '../nh/objects.h.js';
import { NUMMONS } from '../nh/permonst.h.js';
import { ACH } from '../nh/you.h.js';
import { branchName, dungeonName, levelName, prizeLine, rulesName, topologyLevel } from './extensions/names.js';
import { acceptSelection, clearChoice, choose, enabled, mods, value } from './extensions/mods.js';
import { lineBegun, lineRemembered } from './livesnap/messagemoves.js';
import { levelSaved, readingKeptLevels } from './livesnap/levelmoves.js';

// The engine's constants this module answers with. It may not import them: the engine's
// headers (js/nh/*.h.js) import the runtime, which imports this module.
const P2_RUN = 0;          // include/p2.h enum p2_answer: NetHack goes on as without the modules
const ECMD_OK = 0;         // include/hack.h: a command that took no time
const NO_COMMAND = -1;     // the extended-command lookup's answer for an empty or escaped line
const cBoolean = (yes) => (yes ? 1 : 0);

// The extension hooks' answers while no session is installed (the Phase 1 runSegment path,
// tools): as when no module listens, NetHack goes on with its own code.
const nethackGoesOn = () => P2_RUN;
const noModuleHooks = {
    p2_cmd_before: nethackGoesOn, p2_hero_step: nethackGoesOn, p2_hero_bump() {}, p2_hero_kick: nethackGoesOn,
    p2_hero_climb: nethackGoesOn, p2_level_leave() {}, p2_level_travel() {}, p2_end_turn: nethackGoesOn,
    p2_attack_monster: nethackGoesOn, p2_monster_lifesave: nethackGoesOn, p2_object_used: nethackGoesOn,
    p2_monster_action: nethackGoesOn, p2_monster_attack_hero: nethackGoesOn, p2_monster_killed() {},
    p2_chat: nethackGoesOn, p2_pickup() {}, p2_pick_lock: nethackGoesOn,
    p2_door_begin() {}, p2_door_end() {}, p2_door_line() { return false; },
};

const defaults = {
    boundary() {}, extendedCommand() {}, extendedCommandCancelled() {}, undoCommand() {},
    async loadModules() {}, async buildLevel() { return 0; },
    describeSquare() { return 'map_description: no module is building this level'; }, descriptionAt() { return undefined; },
    monsterLike(index) { return index; }, objectLike(index) { return index; }, objectSpec() { return undefined; },
    monsterCount() { return NUMMONS; }, objectCount() { return NUM_OBJECTS; },
    reflectionSource() { return -1; }, reflectionTarget() { return -1; }, floatingSupport() { return false; },
    async transferLanding() {},
    modulesText() { return '[]'; }, async restoreModules() {},
    async importGame() { return false; }, imported() { return false; }, importName() { return null; }, importResumed() { return false; },
    hooks: noModuleHooks,
};
export const host = { ...defaults };
export function resetHost() { Object.assign(host, defaults); }

/** C: the first key of a top-level command is about to be read from the player (cmd.c). */
export function p2_boundary() { host.boundary(); }

/** C: a new game is about to be made (allmain.c newgame): load the enabled extension modules. */
export async function p2_modules_load() { await host.loadModules(); }

/** C (Lua, nh.p2_build): build the module level its argument names, in this level's Lua state (patch 008). */
export async function p2_level_build(state) { return host.buildLevel(state); }

/** C: the mods option (options.c optfn_mods) starts its list over: defaults (true) or empty. */
export function p2_mods_clear(toDefault) { clearChoice(toDefault); }
/** C: one name the mods option lists; an error message (C string) or null. */
export function p2_mods_add(name) {
    const error = choose(cstrToBytes(name));
    return error === null ? null : cstrFromBytes(error);
}
/** C: the mods option's value (C string). */
export function p2_mods_value() { return cstrFromText(value()); }

/** C (the extensions selector, wintty.c): how many modules are configured. */
export function p2_extensions_count() { return mods.installed.length; }
/** C: the name of configured module i (C string). */
export function p2_extension_name(i) { return cstrFromText(mods.installed[i].name); }
/** C: its description (C string, maybe empty). */
export function p2_extension_description(i) { return cstrFromText(mods.installed[i].description); }
/** C: whether it is enabled now (1 or 0). */
export function p2_extension_enabled(i) { return cBoolean(enabled().includes(mods.installed[i])); }
/** C: module i was selected when the player pressed Enter (p2_extensions_accept follows). */
const picked = [];
export function p2_extension_pick(i) { picked.push(i); }
/** C: those are the enabled modules now. */
export function p2_extensions_accept() { acceptSelection(picked.splice(0)); }

/** C (#version, version.c): "Extensions: Quendor 5" for the enabled modules, or "" (C string). */
export function p2_extensions_line() {
    const on = enabled();
    return cstrFromText(on.length ? `Extensions: ${on.map((m) => `${m.name} ${m.version}`).join(', ')}` : '');
}

// The names a module gives the branch it replaces and its levels (patch 007; extensions/names.js).
// A name that stays native is returned as given, the same C string.
/** C: a dungeon's name as shown. */
export function p2_dungeon_name(dname) {
    const name = cstrToText(dname);
    return dungeonName(name) === name ? dname : cstrFromText(dungeonName(name));
}
/** C: a special level's name as shown. */
export function p2_level_name(proto) {
    const id = cstrToText(proto);
    return levelName(id) === id ? proto : cstrFromText(levelName(id));
}
/** C (topl.c, getline.c): the top line begins at `move` (-1: none). */
export function p2_topline_begun(move) { lineBegun(move); }
/** C (remember_topl): the message ring's slot `slot` keeps the top line. */
export function p2_topline_remembered(slot) { lineRemembered(slot); }
/** C (savelev): level `ledger`'s file was written at `move`. */
export function p2_level_saved(ledger, move) { levelSaved(ledger, move); }
/** C (restore_waterlevel, patch 031): whether a Livesnap export is reading kept levels, which keep their bubbles as filed. */
export function p2_reading_kept_level() { return cBoolean(readingKeptLevels); }
/** C (fixup_level_locations): the special level to find for a role of dungeon_topology. */
export function p2_topology_level(name) {
    const level = cstrToText(name);
    return topologyLevel(level) === level ? name : cstrFromText(topologyLevel(level));
}
/** C: Sokoban's name in a sentence ("The " lowered), or before a noun (dropped). */
export function p2_branch_name(beforeNoun) { return cstrFromText(branchName(!!beforeNoun)); }
/** C: the branch's rules name, or "". */
export function p2_rules_name() { return cstrFromText(rulesName()); }
/** C (record_achievement): the #chronicle line of achievement `achievement`'s prize. */
export function p2_prize_line(achievement, message, objectName) {
    const [text, name] = [cstrToText(message), cstrToText(objectName)];
    return cstrFromText(achievement === ACH.SOKO_PRIZE ? prizeLine(text, name) : `${text} ${name}`);
}

// A module's descriptions of map squares (patch 010; extensions/descriptions.js).
/** C (des.map_description): describe absolute <x, y> of the level being built; why not (C string), or null. */
export function p2_map_description(x, y, text, glyph, color) {
    const given = (p) => (p === null ? undefined : cstrToText(p));
    const refusal = host.describeSquare(x, y, { text: cstrToText(text), glyph: given(glyph), color: given(color) });
    return refusal === null ? null : cstrFromText(refusal);
}
/** How a square of the hero's level is drawn with a description's symbol, character or color (display.c). */
const NOT_DESCRIBED = 0, DESCRIBED_BACKGROUND = 1, DESCRIBED_ANYTHING = 2;
/**
 * C: whether <x, y> is drawn with its description: while the square shows its own background,
 * or whatever it shows (a landmark a permuteRectangles frame paints there).
 */
export function p2_described(x, y) {
    const description = host.descriptionAt(x, y);
    if (!description || !(description.symbol >= 0 || description.character || description.colorIndex >= 0)) return NOT_DESCRIBED;
    return description.painted ? DESCRIBED_ANYTHING : DESCRIBED_BACKGROUND;
}
/** C: its map symbol (S_*), or -1. */
export function p2_described_symbol(x, y) { return host.descriptionAt(x, y)?.symbol ?? -1; }
/** C: its own character, or 0. */
export function p2_described_char(x, y) { return host.descriptionAt(x, y)?.character ?? 0; }
/** C: its color (CLR_*), or -1. */
export function p2_described_color(x, y) { return host.descriptionAt(x, y)?.colorIndex ?? -1; }
/** C (farlook): the text of <x, y>'s description, or "" (C string). */
export function p2_described_text(x, y) {
    const description = host.descriptionAt(x, y);
    return description ? cstrFromText(description.text) : cstrFromText('');
}

// The types modules declare (extensions/types.js): after NetHack's own, and drawn with the glyph
// of the type they are made like.
/** C: how many monster types there are, module types included (patch 011: ismnum, name lookups). */
export function p2_nummons() { return host.monsterCount(); }
/** C: how many object types there are, module types included. */
export function p2_numobjects() { return host.objectCount(); }
/** C (display.h glyph macros): the monster type whose glyph draws monster type `index`. */
export function p2_drawn_monster(index) { return index < NUMMONS ? index : host.monsterLike(index); }
/** C: the object type whose glyph draws object type `index`. */
export function p2_drawn_object(index) { return index < NUM_OBJECTS ? index : host.objectLike(index); }

// What a module's object type declares beyond its `like` (patch 017).
/** C: whether object type `otyp` is a module's. */
export function p2_module_object(otyp) { return cBoolean(otyp >= NUM_OBJECTS); }
/** C (obj.h Is_box, xname, doread): the native type object type `otyp` is made like; itself if native. */
export function p2_object_like(otyp) { return otyp < NUM_OBJECTS ? otyp : host.objectLike(otyp); }
/** C (lift_object, can_carry, meatobj, autopick_testobj): a fixture's line (C string), or null. */
export function p2_fixed_line(otyp) {
    const line = host.objectSpec(otyp)?.fixed;
    return line === undefined ? null : cstrFromText(line);
}
/** C (in_container, tipcontainer_gettarget, doname): whether `otyp` is a box that holds nothing. */
export function p2_holds_nothing(otyp) { return cBoolean(host.objectSpec(otyp)?.holds === false); }
/** C (invoke_ok, arti_invoke): whether #invoke offers object type `otyp` to its module. */
export function p2_invokable(otyp) { return cBoolean(host.objectSpec(otyp)?.invokable === true); }
/** C (patch 018: p2_dochug, mattacku): whether monster type `pmidx` is a module's. */
export function p2_module_monster(pmidx) { return cBoolean(pmidx >= NUMMONS); }

/** C: the # line just looked up, or the extmenu choice (cmd.c p2_extcmds_match, p2_extcmd_menu):
 *  #undo or #redo with count n; -1 for #? or #, which prompt again; 0 for any other command, a
 *  move that runs next. */
export function p2_extcmd(count) { host.extendedCommand(count); }
/** C: the # line was empty or escaped, or the extmenu menu cancelled: no move; the lookup's -1. */
export function p2_extcmd_cancel() { host.extendedCommandCancelled(); return NO_COMMAND; }
/** C: #undo (dir -1) or #redo (+1) ran; the host acts once the command has ended. ECMD_OK. */
export function p2_undo_cmd(direction) { host.undoCommand(direction); return ECMD_OK; }

// A module's mirrors (patch 013; extensions/map.js).
/** C (show_glyph): the square x + y * COLNO whose content <x, y> shows, or -1. */
export function p2_reflection_source(x, y) { return host.reflectionSource(x, y); }
/** C (flush_screen): the i-th square that shows a reflection, or -1 past the last. */
export function p2_reflection_target(i) { return host.reflectionTarget(i); }

/** C (patch 016): whether <x, y> is a pool a module's raft keeps dry (extensions/water.js). */
export function p2_floating_support(x, y) { return cBoolean(host.floatingSupport(x, y)); }

/** C (deferred_goto, patch 022): put the hero where api.transfer asked (extensions/movement.js). */
export async function p2_transfer_landing() { await host.transferLanding(); }

/** C (dosave0, patch 024): the game's modules and their state, as its save keeps them (extensions/index.js). */
export function p2_modules_text() { return cstrFromText(host.modulesText()); }
/** C (dorecover, patch 024): load the save's modules and give them their state. */
export async function p2_modules_restore(text) { await host.restoreModules(cstrToText(text)); }

/** C (main, patch 025): fill the game from a Livesnap record, if this session imports one; whether it did. */
export async function p2_import_game() { return cBoolean(await host.importGame()); }
/** C (moveloop): whether the game was imported (its start is p2_import_preamble). */
export function p2_imported() { return cBoolean(host.imported()); }
/** C (unixmain.c main): an import's player name into `plname`, in place of plnamesuffix(); FALSE if no import. */
export function p2_import_name(plname) {
    const name = host.importName();
    if (name === null) return cBoolean(false);
    cstrInto(plname, name, plname.buf.length - plname.off);
    return cBoolean(true);
}
/** C (moveloop_core, patch 030): TRUE on the first pass after an import, which skips the screen update the record was taken after. */
export function p2_import_resumed() { return cBoolean(host.importResumed()); }

// The extension hooks (patch 012). Each is the function of the same name in extensions/hooks.js,
// which a session installs as host.hooks: that module reads the engine's records, and this one
// may not import the engine (the transpiler loads it to learn the runtime's names).
const hook = (name) => async (...args) => host.hooks[name](...args);
export const p2_cmd_before = hook('p2_cmd_before'), p2_hero_step = hook('p2_hero_step'),
    p2_hero_bump = hook('p2_hero_bump'), p2_hero_kick = hook('p2_hero_kick'), p2_hero_climb = hook('p2_hero_climb'),
    p2_level_leave = hook('p2_level_leave'), p2_level_travel = hook('p2_level_travel'), p2_end_turn = hook('p2_end_turn'),
    p2_attack_monster = hook('p2_attack_monster'), p2_monster_lifesave = hook('p2_monster_lifesave'),
    p2_object_used = hook('p2_object_used'), p2_monster_action = hook('p2_monster_action'),
    p2_monster_attack_hero = hook('p2_monster_attack_hero'), p2_monster_killed = hook('p2_monster_killed'),
    p2_chat = hook('p2_chat'), p2_pickup = hook('p2_pickup'), p2_pick_lock = hook('p2_pick_lock'),
    p2_door_line = hook('p2_door_line');
// The marks around a door line (c-patch 023) are synchronous: they only note the line.
export const p2_door_begin = (x, y, command, action) => host.hooks.p2_door_begin(x, y, command, action);
export const p2_door_end = () => host.hooks.p2_door_end();

// The kinds of attack in the payloads of attack_monster and hero_attack_monster (patch 015).
/** The effects bhitm (zap.c) gives a monster, by the wand, spell or potion that has it. */
const ZAP_KINDS = new Map([
    [[WAN_STRIKING, SPE_FORCE_BOLT], 'striking'], [[WAN_SLOW_MONSTER, SPE_SLOW_MONSTER], 'slow'],
    [[WAN_SPEED_MONSTER], 'speed'], [[WAN_UNDEAD_TURNING, SPE_TURN_UNDEAD], 'turn-undead'],
    [[WAN_POLYMORPH, SPE_POLYMORPH, POT_POLYMORPH], 'polymorph'], [[WAN_CANCELLATION, SPE_CANCELLATION], 'cancellation'],
    [[WAN_TELEPORTATION, SPE_TELEPORT_AWAY], 'teleportation'], [[WAN_MAKE_INVISIBLE], 'invisibility'],
    [[WAN_LOCKING, SPE_WIZARD_LOCK], 'locking'], [[WAN_PROBING], 'probing'], [[WAN_OPENING, SPE_KNOCK], 'opening'],
    [[SPE_HEALING, SPE_EXTRA_HEALING], 'healing'], [[WAN_LIGHT, SPE_LIGHT], 'light'], [[WAN_SLEEP, SPE_SLEEP], 'sleep'],
    [[SPE_STONE_TO_FLESH], 'stone-to-flesh'], [[SPE_DRAIN_LIFE], 'drain-life'],
].flatMap(([types, name]) => types.map((type) => [type, `magic:${name}`])));
/** C (bhitm): the kind of the effect of object type `otyp` on a monster (C string). */
export function p2_zap_kind(otyp) { return cstrFromText(ZAP_KINDS.get(otyp) ?? 'magic:nothing'); }

/** The rays, by their damage type (zap.c: ZT_MAGIC_MISSILE ... ZT_ACID). */
const RAY_KINDS = ['magic-missile', 'fire', 'cold', 'sleep', 'death', 'lightning', 'poison-gas', 'acid'];
/** C (dobuzz): the kind of a ray of damage type `damageType` (C string). */
export function p2_ray_kind(damageType) { return cstrFromText(`magic:${RAY_KINDS[damageType]}`); }
