// js/phase2/bridge.js: the JavaScript side of include/p2.h, the functions the Phase 2 patch
// series (transpiler/c-patches/) calls from the C. The transpiled code reaches them as
// $c.<name>: js/crt/index.js re-exports this module.
//
// The engine is one process per session; the session that owns it installs its handlers
// in `host` (js/phase2/game.js) and puts the defaults back when it ends.
import { cstrToJs, lit } from '../crt/mem.js';
import { branchName, dungeonName, levelName, rulesName } from './extensions/names.js';
import { acceptSelection, clearChoice, choose, enabled, mods, value } from './mods.js';

const defaults = { boundary() {}, extcmd() {}, extcmdCancel() {}, undoCmd() {}, async modulesLoad() {}, async levelBuild() { return 0; } };
export const host = { ...defaults };
export function resetHost() { Object.assign(host, defaults); }

/** C: the first key of a top-level command is about to be read from the player (cmd.c). */
export function p2_boundary() { host.boundary(); }

/** C: a new game is about to be made (allmain.c newgame): load the enabled extension modules. */
export async function p2_modules_load() { await host.modulesLoad(); }

/** C (Lua, nh.p2_build): build the module level its argument names, in this level's Lua state (patch 008). */
export async function p2_level_build(state) { return host.levelBuild(state); }

/** C: the mods option (options.c optfn_mods) starts its list over: defaults (true) or empty. */
export function p2_mods_clear(toDefault) { clearChoice(toDefault); }
/** C: one name the mods option lists; an error message (C string) or null. */
export function p2_mods_add(name) {
    const err = choose(cstrToJs(name));
    return err === null ? null : lit(err);
}
/** C: the mods option's value (C string). */
export function p2_mods_value() { return lit(value()); }

/** C (the extensions selector, wintty.c): how many modules are configured. */
export function p2_extensions_count() { return mods.installed.length; }
/** C: the name of configured module i (C string). */
export function p2_extension_name(i) { return lit(mods.installed[i].name); }
/** C: its description (C string, maybe empty). */
export function p2_extension_description(i) { return lit(mods.installed[i].description); }
/** C: whether it is enabled now (1 or 0). */
export function p2_extension_enabled(i) { return enabled().includes(mods.installed[i]) ? 1 : 0; }
/** C: module i was selected when the player pressed Enter (p2_extensions_accept follows). */
const picked = [];
export function p2_extension_pick(i) { picked.push(i); }
/** C: those are the enabled modules now. */
export function p2_extensions_accept() { acceptSelection(picked.splice(0)); }

/** C (#version, version.c): "Extensions: Quendor 5" for the enabled modules, or "" (C string). */
export function p2_extensions_line() {
    const on = enabled();
    return lit(on.length ? `Extensions: ${on.map((m) => `${m.name} ${m.version}`).join(', ')}` : '');
}

// The names a module gives the branch it replaces and its levels (patch 007; extensions/names.js).
// A name that stays native is returned as given, the same C string.
/** C: a dungeon's name as shown. */
export function p2_dungeon_name(dname) {
    const name = cstrToJs(dname);
    return dungeonName(name) === name ? dname : lit(dungeonName(name));
}
/** C: a special level's name as shown. */
export function p2_level_name(proto) {
    const id = cstrToJs(proto);
    return levelName(id) === id ? proto : lit(levelName(id));
}
/** C: Sokoban's name in a sentence ("The " lowered), or before a noun (dropped). */
export function p2_branch_name(beforeNoun) { return lit(branchName(!!beforeNoun)); }
/** C: the branch's rules name, or "". */
export function p2_rules_name() { return lit(rulesName()); }

/** C: the # line just looked up, or the extmenu choice (cmd.c p2_extcmds_match, p2_extcmd_menu):
 *  #undo or #redo with count n; -1 for #? or #, which prompt again; 0 for any other command, a
 *  move that runs next. */
export function p2_extcmd(n) { host.extcmd(Number(n)); }
/** C: the # line was empty or escaped, or the extmenu menu cancelled: no move; the lookup's -1. */
export function p2_extcmd_cancel() { host.extcmdCancel(); return -1; }
/** C: #undo (dir -1) or #redo (+1) ran; the host acts once the command has ended. ECMD_OK. */
export function p2_undo_cmd(dir) { host.undoCmd(dir); return 0; }
