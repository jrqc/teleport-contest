// js/crt/index.js: the C runtime as one namespace ($c in generated code).
export * from './int.js';
export * from './mem.js';
export * from './va.js';
export * from './printf.js';
export * from './stdio.js';
export * from './string.js';
export * from './ctype.js';
export * from './time.js';
export * from './qsort.js';
export { nhl_alloc } from '../hand/nhlua.js';   // annotations functions.nhl_alloc
export * from './alloc.js';
export { unraw, STALE } from './serial.js';
export { cellInit, cellCopy } from './ucell.js';
export * from './proc.js';
export * from './fs.js';
export * from './scanf.js';
export * from './termcap.js';
import * as fsModule from './fs.js';
import { setFs } from './stdio.js';
setFs(fsModule);
export * from './isaac64-glue.js';
// the host functions the Phase 2 patch series calls (include/p2.h)
export { p2_boundary, p2_mods_clear, p2_mods_add, p2_mods_value, p2_extcmd, p2_extcmd_cancel, p2_undo_cmd, p2_modules_load,
    p2_extensions_count, p2_extension_name, p2_extension_description, p2_extension_enabled, p2_extension_pick,
    p2_extensions_accept, p2_extensions_line, p2_dungeon_name, p2_level_name, p2_branch_name,
    p2_rules_name, p2_prize_line, p2_level_build, p2_map_description, p2_described, p2_described_symbol, p2_described_char,
    p2_described_color, p2_described_text, p2_drawn_monster, p2_drawn_object,
    p2_nummons, p2_numobjects, p2_cmd_before, p2_end_turn, p2_hero_bump, p2_hero_climb, p2_hero_kick, p2_hero_step,
    p2_level_leave, p2_level_travel, p2_reflection_source, p2_reflection_target, p2_attack_monster,
    p2_monster_lifesave, p2_ray_kind, p2_zap_kind, p2_floating_support, p2_module_object, p2_object_like,
    p2_fixed_line, p2_holds_nothing, p2_invokable, p2_object_used, p2_module_monster, p2_monster_action,
    p2_monster_attack_hero, p2_monster_killed, p2_chat, p2_pickup, p2_pick_lock, p2_transfer_landing,
    p2_door_begin, p2_door_end, p2_door_line, p2_modules_text, p2_modules_restore,
    p2_import_game, p2_imported, p2_topology_level, p2_topline_begun, p2_topline_remembered,
    p2_level_saved, p2_import_name, p2_import_resumed, p2_reading_kept_level } from '../adapter/bridge.js';
// every module's file-scope and function statics, for the undo history (js/adapter/undo/state.js)
export { statics } from './statics.js';
