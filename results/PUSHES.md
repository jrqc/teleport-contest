# Pushes to main

Every push to `origin/main` (UTC, from `git reflog show refs/remotes/origin/main`), with the
step it carries. The judge does not publish the commit it scored: a judge run scored the last
push before its `lastScored` time (CLAUDE.md section 7). If a judge run drops below 100%, the
step to revert is the one pushed last before that run.

| Pushed (UTC) | Head | Step |
|---|---|---|
| 2026-11-19 21:11 | `8a5bfb6` | Docs: METHODS.md, method/ (judged 2026-11-22 18:29: 100/100) |
| 2026-11-22 22:38 | `8a9d975` | CLAUDE.md section 7 row; churn benchmark baseline |
| 2026-11-22 23:24 | `4f4680b` | Readability P1: RNG calls without caller tags |
| 2026-11-23 00:45 | `a66176f` | Readability P2: named constants |
| 2026-11-23 01:39 | `913bf50` | Readability P3: macros as functions |
| 2026-11-23 04:05 | `fb50c24` | Readability P2c-1: tables as literals |
| 2026-11-23 05:32 | `a17eef9` | Readability P2c-2: constant namespaces |
| 2026-11-23 15:54 | `95b3095` | Readability P4: C comments and notices |
| 2026-11-23 16:43 | `7f196ad` | Readability: fortify names |
| 2026-11-23 17:37 | `eec068c` | Readability: JSDoc from C signatures |
| 2026-11-23 18:22 | `e321f99` | Readability: === for pointers to record array elements |
| 2026-11-23 19:17 | `38d287c` | Readability P5: wrapper reduction |
| 2026-11-23 20:03 | `c44d6c4` | Readability: const locals, declared at first assignment |
| 2026-11-23 20:11 | `4273930` | Handoff note (method/HANDOFF.md), tools/analysis scripts |
| 2026-11-24 01:30 | `8ded0ff` | Readability: string literals as tagged templates |
| 2026-11-24 02:29 | `767801b` | Readability (a): === for record-pointer comparisons (one ElemPtr per position); per-move profile |
| 2026-11-24 03:18 | `6fe9c78` | Readability (b): more macro expansions as calls (Role_if, rn1, strcmpi, max, Is_waterlevel...) |
| 2026-11-24 04:02 | `b23c4a7` | Readability (c): the C's line breaks in long statements |
| 2026-11-24 04:47 | `8e69e35` | Readability (d): no `| 0` on loop steps that cannot overflow |
| 2026-12-02 20:26 | `206f231` | Phase 2 M0: Base adapter (phase2-adapter.mjs -> js/phase2), C patch 001-p2-boundary, readability (e) reverted; carries main's 3 readability (e) commits and their revert |
| 2026-12-02 21:20 | `07e7a4c` | Phase 2: the mods option (c-patches 002, js/phase2/mods.js) |
| 2026-12-04 08:43 | `4a49961` | Phase 2 M1: undo and redo (js/phase2/history.js, state.js; c-patches 003), prefix phase (D36), undo gate |
| 2026-12-04 20:07 | `fa59d74` | Phase 2: undo fuzzer on saved, restored and bones games; contract fuzz and the UTF-8 launch config fix; Linux-parity recorder text (D37); undo memory tool; UNDO.md conformance audit (110/110) |
| 2026-12-04 21:28 | `c79cc2d` | M2 part 1: map descriptions, module types, hooks part 1, mirrors and map operations, movement operations, permuteRectangles (c-patches 010 to 014); the kit Quendor game plays through its 66 keys; Base fix for the hooks with no session installed |
| 2026-12-05 12:07 | `09a59cd` | M2 part 2: hooks attack_monster, hero_attack_monster, monster_lifesave (c-patch 015, its ray hook a guard); a module's raft, floatState's dry floating support (016); readability: js/phase2 read without comments, undo copies as closures, one entry module each for undo, extensions and livesnap |
| 2026-12-05 17:11 | `c31c04c` | M2 part 3: module object types' rules (fixed, holds, invokable, like a box or the novel) and object_used (c-patch 017, line-neutral); module types as elements of the type tables; the monster hooks monster_action, monster_attack_hero, monster_killed, chat and pickup (018) |
| 2026-12-05 18:13 | `b3e6932` | M2 part 4: room for 32 module artifacts (c-patch 020) and createObject's artifact; the pick_lock hook (021); api.teleport() to a random spot (019); api.passage, setTerrain, markPrize, sendObject, the prize's chronicle line (007); api.transfer and its landing (022); the door_message hook at every door line API.md lists (023); constant namespaces see a sized table's items |
| 2026-12-05 20:36 | `2ee1e46` | M2 crash fuzzing: a NetHack save keeps the game's extension modules and their api.state, and a restore loads them before reading the save (c-patch 024, D41; a game saved with a module could not be restored); tools/extensions/crash-fuzz.mjs |
| 2026-12-05 21:09 | `e834e38` | Readability pass (b), round 2: undo's object-graph copy moved to js/crt/snapshot.js (copyGraph as a GraphCopy class, writeBack), named statics parts, table columns, route results, # line codes and undoConduct; the bridge's and hooks' names, C strings as text, undoable state |
| 2026-12-08 12:08 | `a0f8e6d` | M3 Livesnap import of a base game (D42): c-patch 025 (main() imports where it would restore a save; p2_import_preamble; no config-file errors at an import's boot), js/phase2/livesnap/ (import in dorecover()'s order, field tables in fields/); exportLivesnap still refuses; timers, light sources, regions, worms and the priest/minion/shopkeeper/guard extras refused for now |
| 2026-12-09 13:13 | `d25f282` | M3 import parts 2 and 3 (d61d555, abd5ce3, d25f282; c-patch 025 2556f23/1552a37): monster extras, timers, light sources, wish history; gas clouds, long worms, monster remnants in objects, cemetery, shop damage, exclusion zones, an engulfed hero, statusTimeShown, the oracles, the tutorial's callbacks, hooks and hunger warning; a disguise's detail; stale pointers after a restore. Refused: the tutorial's suspended game, the Planes of Water and Air, module data (Quendor next). exportLivesnap still refuses |
| 2026-12-09 15:36 | `ea27ea7` | M3 Quendor saves and exact export (70acb3e..ea27ea7; c-patches 026, 027): the modules and map-descriptions extensions; a module's top level is Sokoban's end (026); each message line's move (027); versionInformationInitialized; the presentation's display options and map window (options the import cannot set yet must equal the launch's); permuteRectangles leaves exclusion zones as row runs and the moved hero's previous position; session.exportLivesnap() returns the record, every level written (the others read from their level files inside an undo capture, D43), and is refused past 6 s of level reading; an imported inactive level's file written as when it was left |
| 2026-12-09 21:25 | `c24e385` | M3 Livesnap refusals lifted (26 commits after `ea27ea7`; c-patches 028–031 with regenerated js/nh): each level file's move (028, cold export of a 29-level game 1,055 ms), an import's player name from the record (029), the resumed screen update skipped (030), the Planes of Water and Air (031); monsters between levels, SYMBOLS overrides written, persistent inventory, inactive levels' regions, remembered map and egg knowledge, history facts, ball and chain; the tutorial's suspended game (D45), display options changed in play and status highlight rules (D46), used-up unpaid objects on any level; D44 (invalid UTF-8 written as U+FFFD) |
| 2026-12-10 11:14 | `18536e0` | Browser fix (the hosted Play page failed to load: "Failed to fetch dynamically imported module .../phase2-adapter.mjs"): js/phase2/livesnap imported isDeepStrictEqual from node:util, which browsers lack; js/phase2/livesnap/equal.js jsonEqual() (members in any order, arrays in order, numbers by value) replaces it. New gates: tools/p2/browser-imports.mjs (every import under the sources must load in a browser) and tools/p2/browser-check.mjs (the worked example in headless Chrome equals Node's, observation for observation) |
| 2026-12-10 12:08 | `bc1cc55` | Livesnap readability (7a900ca: export and import read top-down by named steps; engine-globals, withDefaults/omitDefaults, lists.js, loadLuaScript, named sizes; levels-check removed); import lines anchored to the baseline's (53deed2 transpiler, 0bca57f js/nh: -17,582 B); undo tables read with Object.values() (5587c8a: capture on ^R 5.37 -> 4.50 ms, restore 5.52 -> 4.77 ms; fd70d0c had doubled both); an import's settings compared with their defaults (9226a5c: tzOffset 0, configfile_path); undo fuzz kind 'quendor' |
| 2026-12-10 12:21 | `a1cf115` | browser-check: Chrome started as arm64 under Rosetta, waits for its exit (tools only; with 84d335a's PUSHES/LOG rows; row added 2026-12-11 from the remote-tracking reflog) |
| 2026-12-11 08:20 | `80d52b2` | D47 (rn2 argument checks kept, owner); D48 undo column functions: transpiler emits $columns/$sameColumns for the 10 record classes holding 86% of a capture (13c175a, 4852cab), snapshot tables use them and lone records copy as value lists (d41c37f): capture on ^R 4.50 -> 2.57 ms, restore on ^Z 4.75 -> 2.73 ms; marker parser buffer doubles instead of copying per byte (b27a6dd): whole ^R step 6.27 -> 5.41 ms |
| 2026-12-11 08:35 | `aad9003` | Extensions: api.des.* outside build(api) runs as API.md 4 defines (origin 0,0, window COLNO x ROWNO, no room, level flags kept, coder freed, newsym on a made or changed trap, no extra RNG: in gl.luacore); was a refusal that stopped a Quendor game at the quarry hall's reset |
| 2026-12-11 10:15 | `623ba14` | tools/livesnap/schema-check (exports validated as the judge does: envelope, livesnap.schema.json, entity refs, plain authority facts; 4240af9); Livesnap migrating monsters (six migration fields, [0,0], empty track, speciesLeftovers, unmodeledState.mstate) and migrating objects (placement migrating, was refused) (6b2bda3); heap captures keep their handle objects: #undo then #redo past a Lua state's handle trapped at the next save (b5fba7e); docs (623ba14) |
