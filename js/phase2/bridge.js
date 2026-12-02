// js/phase2/bridge.js: the JavaScript side of include/p2.h, the functions the Phase 2 patch
// series (transpiler/c-patches/) calls from the C. The transpiled code reaches them as
// $c.<name>: js/crt/index.js re-exports this module.
//
// The engine is one process per session; the session that owns it installs its handlers
// in `host` (js/phase2/game.js) and puts the defaults back when it ends.

const defaults = { boundary() {} };
export const host = { ...defaults };
export function resetHost() { Object.assign(host, defaults); }

/** C: the first key of a top-level command is about to be read from the player (cmd.c). */
export function p2_boundary() { host.boundary(); }
