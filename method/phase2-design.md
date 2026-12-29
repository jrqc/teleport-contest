# Phase 2 design: adapter, undo/redo, Livesnap, extensions

Status: **draft for the owner's approval** (2026-12-02). Nothing below has been built yet. Every
number comes from Stage 1 runs (results/LOG.md, results/p2/). Sources of truth: `phase2/`
documents for rules and API; the C tree for behaviour.

## 0. Where we stand, and the principle

**Stage 1 numbers.**

| Measure | Value |
|---|---|
| Base parity | 44/44 public recipes re-recorded with the kit's recorder; 11,405/11,405 screens; 805,880/805,880 RNG calls |
| Fuzzer | 4/4 regression cases; a 54/54 random batch |
| Delta | 656,272 added bytes, 39.75/50 (js/nh 608,242: 383,174 NetHack + 225,068 Lua; js/data 44,794; runtime 2,263) |

**The adapter is still the Stage 0 stub, so the judge can score nothing.** No revision we have
pushed contains a working adapter: `origin/main` is still the Phase 1 baseline. Milestone M0 (§f)
fixes that first, and needs the owner's approval to merge into `main`.

**Principle (owner, 2026-12-02):**

- **C-level changes** (hook call sites, dynamic type counts, the undo/redo commands) are a patch
  series in the repo, `transpiler/c-patches/NNN-name.patch`. The transpiler applies it to a copy
  of `nethack-c/recorder/src` and reads the copy through a clang VFS overlay. The recorder tree
  is never modified, and the recorder binary never sees these patches (the overlay mechanism
  is already proven by `tools/p2/undo-probe/build.sh`).
- **New behaviour** is hand-written, idiomatic JS under `js/adapter/`.
- **The link between the two** is one C function per event, `p2_<name>()`, declared `extern` in
  a new header `include/p2.h`. The emitter already maps a called name that `js/crt/index.js`
  exports to `$c.<name>`. `js/crt/index.js` re-exports these functions from
  `js/adapter/bridge.js`, so each hook costs one generated line. A bridge function that can
  prompt is listed in `transpiler/annotations.jsonc` as blocking, so its callers become async.

**Layout:**

| File | Contents | Estimated size |
|---|---|---|
| `phase2-adapter.mjs` | `export * from './js/adapter/adapter.js'` | 1 line |
| `js/adapter/adapter.js` | `createSession`, `importLivesnap`, the session object | 4 KB |
| `js/adapter/game.js` | one engine run, key by key; observations | 6 KB |
| `js/adapter/bridge.js` | the `p2_*` functions the C calls | 3 KB |
| `js/adapter/history.js` | the undo ring, `^Z` and counts, conduct | 7 KB |
| `js/adapter/livesnap/` | `fields.js` (the table), `walk.js`, `import.js`, `derive.js`, `ids.js` | ~100 KB |
| `js/adapter/ext/` | `load.js`, `api.js`, `hooks.js`, `types.js`, `des.js`, `state.js`, `mods.js` | ~75 KB |

**One game per process.** The engine keeps its state in module-level variables, so one session
is live at a time. `createSession` and `importLivesnap` close any open session. `close()` ends
the engine run; the next boot resets every module (`$initG`, the modules' `$init`, the runtime),
as `tools/p2/score.mjs` already relies on for 44 sessions in one process.

## a) Undo and redo

### The history ring

- `history.js` holds `limit + 1` history points: the current boundary plus
  `config.historyLimit ?? 100` behind it. A redo tail follows the current index.
- An undo of N moves steps back `min(N, available)` points; a redo of N steps forward.
- A new move drops the tail (see conduct, below).
- A point is created at every top-level command boundary, that is, every time the engine is
  about to read the first key of a command.

### Where the boundary is

C patch `p2-boundary` calls `p2_boundary()` at the top of `parse()`
(cmd.c), just before the first key read, and only when that key will come from the player (not
from the command queue or `^A` replay). The bridge then:

1. sets `phase = 'command'` for the observation of the key that led here;
2. asks `history.js` to capture, unless this boundary was reached by undo or redo themselves.

`'prompt'` is any other key read; `'terminal'` is the end of the engine run (game over or saved).

### What a history point holds

| Part | How it is captured | Measured |
|---|---|---|
| Game state + current level | NetHack's own checkpoint write: `savegamestate` + `savelev`, mode `WRITING`, into a memory file. The `probe_capture` code becomes `p2_capture` | 5.3 ms median / 7.2 ms p95; 69 KiB; no side effects (44/44 sessions keep every screen with a capture at every boundary) |
| Other levels | Their level files, held by reference: a level file changes only on a level change, so a point shares every unchanged file with the point before it | none |
| Core and display PRNG | A copy of the two ISAAC64 contexts (`js/crt/isaac64-glue.js` holds them), about 4 KB | none |
| Everything the save format leaves out | The table below | |
| The observation shown at this boundary | `{ screen, turn }` | none |
| Module state | `structuredClone` of each module's `api.state` | none |

**State the save format does not hold, and how each piece is handled.** The save code writes
the `sv*` instance structures, `u`, `flags`, the levels and the chains. Everything else is one of
222 file-scope statics in `js/nh` (Lua and termcap included) and 412 fields of the `g*` instance
structures.

`tools/p2/state-audit.mjs` (new) lists all of them from the transpiler's facts, together with
every function that writes each one. `transpiler/state-audit.jsonc` gives each item one
disposition: **saved**, **recomputed** (named function), **captured** (by which `p2_*_hist`
function), **transient** (invariant at a command boundary), or **constant after startup**. A
test fails on any unclassified item, so a new static in a future checkpoint cannot slip through.

The groups known now:

| State | Where | Handling |
|---|---|---|
| Screen model the observations come from | patch 006's `nomux_buf[24][80]`, cursor, current colour/attr/DEC state (termcap.c) | captured: `p2_nomux_hist()` |
| tty windows | `wins[]` (message window text and state, map/status/menu windows), `ttyDisplay` (cursor, `toplin` state, `dismiss_more`), wintty.c statics (status cache `tty_status`, condition bits, hp bar) | captured: `p2_tty_hist()` in wintty.c |
| Message history and repeat suppression | topl.c statics (`toplines` history ring, `^P` position) | captured: `p2_topl_hist()` |
| Status line cache | `gb.blstats[2][]`, `gb.blinit`, `gc.cond_hilites`, ... (botl.c) | captured: `p2_botl_hist()` |
| Glyph buffer and glyph map | `gg.gbuf`, `gbuf_start/stop`, `gg.glyphmap` (display.c, glyphs.c) | captured (skips the 45% of restore time spent rebuilding the glyph map) |
| Vision | `viz_array`, `could_see`, `gv.vision_full_recalc` (vision.c) | captured, or recomputed by `vision_reset()` + full recalc (decided by the audit and the fuzzer) |
| Options not in `flags` | `iflags` (incl. `iflags.undo`, number_pad), `gc.Cmd` key bindings, menu colours, msgtype, autopickup exceptions, symsets | `iflags` and `gc.Cmd` copied every point (small). The option lists are copied only when the options code has run since the last point (`doset` sets a flag) |
| Command repeat and queues | `gc.command_queue[CQ_CANNED, CQ_REPEAT]`, `gi.in_doagain`, `gl.last_command_count` (`^A` behaviour after an undo) | captured: `p2_cmd_hist()` |
| Per-command transient state | `gm.multi`, occupation, `gk.kickedobj`, `gd.domove_*`, ... | transient: asserted at the boundary in tests |
| Lua core state | `gl.luacore` heap (themes, callbacks); `save_luadata` covers what NetHack keeps | constant after startup apart from `luadata`; the audit lists any global a script writes during play |
| Host state | key queue, RNG log position, animation frames, module listeners | owned by `js/adapter`; listeners are constant after loading |

The `p2_*_hist(NHFILE *)` functions sit in the C file whose statics they cover. They write and
read with the save file primitives (`Sfo_*`/`Sfi_*`, or `bwrite` of a whole array), so a point's
non-save state lands in the same byte buffer as its game state. Estimate: about 250 lines of C
in 8 files.

### Restore

A restore happens only at the boundary hook, with the engine suspended in `parse()`'s first key
read. At every boundary the C stack is the same (`moveloop_core` → `rhack` → `parse`), and
`parse()`'s locals are fresh.

- **From a count typed at the boundary** (`87^Z`), the host first feeds an Esc with output muted,
  which ends the count without RNG and returns to the boundary.
- **From `#undo` / `#redo`**, the command finishes (`ECMD_OK`, no time) and the hook then runs the
  restore.

Steps:

1. free the current level and game state through the save code's freeing paths (`p2_free`,
   0.12 ms measured);
2. `restgamestate` + `getlev(REST_CURRENT_LEVEL)` from the point's buffer;
3. read the `p2_*_hist` parts back;
4. put the level files and PRNG contexts in place;
5. return the point's observation (`rng: []`, `animationFrames: []`).

No `docrt()`: the screen model is restored instead, so nothing is drawn and no output reaches
the observation. Measured cost of steps 1–2 plus a redraw: 14.4 ms median, 18.9 ms p95. Without
the glyph-map rebuild (copied instead) and without `docrt`, the estimate is 6–8 ms.

### Keys and commands

The host (`history.js`) sees every key before the engine.

- **Undo key.** At a boundary, or after a count started there, the undo key with `iflags.undo` on
  triggers an undo and never reaches the game. The undo key is `^Z`, or `^Y` with
  `number_pad:-1`. Count rules (`UNDO.md`):
  - leading zeros are allowed; an all-zero count passes `^Z` through;
  - with `number_pad` the count is typed after `n`;
  - Backspace cancels the count and sends `^Z` to the game.
- **Undo option off.** With `iflags.undo` off, `^Z` reaches NetHack (suspend: "Suspend command
  not available.").
- **`#undo [N]` / `#redo [N]`.** C patch `p2-undo-cmd`:
  - `doundo` and `doredo` call `p2_undo_cmd(dir, n)`;
  - the extended-command lookup accepts `undo`/`redo` followed by one space and a decimal count
    of at least 1, only while `iflags.undo` is on;
  - anything else (`#undo 0`, `#undo x`, or a counted form with undo off) stays an unknown
    command, as the spec requires.
- **Not moves.** The `#undo`/`#redo` keys are not a move. With nothing to do, the screen goes back
  to the one before `#`, which is the current point's observation.
- **Cancelling the `#` prompt** (Esc or Enter on an empty line):
  - with a redo tail, restore the current point;
  - otherwise the post-cancel screen replaces the current point's observation, so the keys
    "join the previous move" (`UNDO.md`, Cancelling).
- **Conduct.** When the first key of a move that drops a non-empty redo tail is typed, the host
  increments `u.uconduct.reserved1` before feeding that key (no time, no PRNG). A point records
  the counter, so undoing such a move lowers it again and redo restores it.
  - C patch `p2-undo-conduct` adds the line "You have used undo N times" to `show_conduct`
    (insight.c), after the wishes and Sokoban lines and before the achievements, using
    `N_times()`.
  - The end-of-game disclosure gets the past tense, "You used undo ...".
- **Terminal.** At phase `'terminal'`, undo and redo are unavailable.

### As built (M1, 2026-12-03)

The plan above changed in three places. The reasons are in `method/decisions.md` D35 and D36.

- **One capture for everything** (`js/adapter/state.js`, D35).
  - A point no longer holds NetHack's checkpoint bytes or `p2_*_hist` parts.
  - Each transpiled module registers its statics as it loads (`$c.statics(...)`, emitted by
    `transpiler/emit/tu.mjs`; registry `js/crt/statics.js`; 94 modules, 618 entries).
  - A capture walks the object graph from those statics and `$G`, and keeps a shallow copy of
    every record, array, typed array, `Map` and `Set` it reaches. A copy is shared with the
    previous point while the object is unchanged.
  - A restore writes the copies back into the same objects, so identities and pointers are
    exactly as at the point. Nothing is recomputed afterwards: the glyph map is captured too.
    `reset_glyphmap()` alone would not do, because it leaves the custom colors, UTF-8 symbols
    and tile numbers that the options and symbol sets write into the same entries.
  - Tables constant after startup are skipped (`mons_init`, the object descriptions, option
    and status templates, `artilist`). In the fuzzer's check mode, every capture verifies they
    did not change. `mons[]` is not among them: `adj_erinys()` rewrites the Erinys entry as
    the hero's alignment abuse grows (found by that check).
- **Speed** (seed 4500, 1,200 keys, then the judge's `^R` workload; local machine):
  - Per record class, the copy, comparison and child walk are compiled once into functions
    over constant property names.
  - An array of records of one class (rm columns, display buffer rows, the glyph map, tty
    screen rows, `mons[]`) is kept as one flat list per array, compared in one loop. This cut
    the objects per capture from 21,423 to 3,834.
  - A restore first captures the live state, then writes back only the objects whose copy
    differs from the point's, and in them only the values that differ. Writing every field
    made the first undo of a game cost 30+ ms: a store to a field that V8 tracks as constant
    deoptimizes the code compiled against it.
  - Result (two runs): capture 2.7 ms on average (8.78 ms with the generic walk, 12.9 ms in
    the first design); `^R` step p95 5.7-7.3 ms, of which capture 2.1-2.9 ms; a `50^Z` step
    7.0-10.0 ms, of which restore 4.5-8.4 ms. Play with history costs 3.55 ms per key
    against 2.70 without. History of 101 points: 58 MiB after GC (131 MiB before the tables).
  - Not yet known: the reference engine's times (the judge allows twice its capture p95, and
    for restore the larger of 10 ms and twice its p95), and resident memory on Linux. On
    macOS, RSS after the workload ranged from 144 to 610 MiB under the judge's 768 MiB heap
    limit, while the live heap was 150-180 MiB.
- **Outside the module state:**
  - the Lua heap, copied when its version changed (`js/crt/heap.js heapState`);
  - storage, as a position in a journal of storage writes (`js/crt/fs.js journalSeek`), which
    also brings other levels' files back.
- **Undo needs no C save or restore code.** Patch 003 keeps only the commands (`#undo N`,
  `#redo N`, `p2_undo_cmd`), the `#` line and extmenu hooks (`p2_extcmds_match`,
  `p2_extcmd_menu`, `p2_extcmd_cancel`) and the conduct line.
- **The engine's stack.** The engine waits for a key inside a suspended async call chain. At
  every command boundary that chain is the same (`parse()`'s first read). Two consequences:
  - A count typed at the boundary (`87^Z`) is ended first with Esc, fed muted. With `altmeta`
    a lone Esc waits for a second key (Meta+key), so a second Esc follows when needed.
  - After a prefix (`F`, `m`, `g`, `G`), `rhack()` calls `parse()` again for the rest of the
    same command. README.md's phase list calls that wait a `'prompt'`. Patch 001 reported it
    as `'command'` until this fix (D36), which also made it an undo and export point.
- **Restored games.** After a save is restored, live records can hold `STALE`, the trap
  object for a pointer read back from save bytes, which NetHack never follows. The walk
  treats it as a value (fuzz saves-31, now in `tools/fuzz/regress.json`). The undo fuzzer
  plays first segments only, so undo inside a restored game is checked only by the adapter
  fuzz batches, which capture at every boundary but never undo.
- **Restore-time PRNG calls.** None remain, since no NetHack restore code runs. Earlier,
  `role_init()` in the restore drew `rn2(100)`. The PRNG state was put back afterwards, but
  the log entry leaked into the next key.
- **Gate:**
  - `tools/undo/fuzz.mjs`: the differential fuzzer of §e, with the fixed-table check on;
  - `tests/phase2/undo.test.mjs`: one test per UNDO.md rule that the fuzzer cannot model
    (cancelled `#`, extmenu, prefix, `0^Z`, undo off, number pad, `historyLimit`, conduct);
  - `tools/undo/statediff.mjs`: dumps the whole state after an undo and after playing
    directly to the same point, and lists every difference (only the screen-marker scratch
    buffer differs).

### Fallbacks if capture or restore is too slow

The judge times forward `^R` moves with history on (ours: about 1.8 ms + 5.3 ms) and the counted
undo back to the start. It allows 2× the reference capture time and max(10 ms, 2× the reference
restore time). The reference's `^R` time is unknown. In order:

1. **Runtime I/O path** (`js/crt`, hand-written, no regenerated lines). In the profile, about a
   third of capture is `write`/`bwrite`/`serial.js` (async frames make the attribution
   approximate). Planned changes:
   - a growable buffer behind memory files;
   - per-type cached field layouts in `serialize`;
   - no `FieldRef` per scalar.
2. **Restore:** copy the glyph map and display caches instead of recomputing them (−45%).
3. **Skip a capture when nothing changed.** If the move consumed no core RNG, did not advance
   `moves`, and the save code's own write counter matches the previous point's, the bytes are
   identical. This is decided by comparing a cheap fingerprint first, so a `^R` move costs a
   fingerprint, not a save. It needs the audit to prove those fields sufficient; otherwise
   it is dropped.
4. **Replay as last resort:** a point holds only keys, keyframes come every K moves, and a
   restore replays at most K−1 moves with output muted. Correct by construction, but a `^R`
   replay costs 1.8 ms a move, so K must be small. Only if 1–3 are not enough.

## b) Livesnap

**Export** (`exportLivesnap()`, only at `phase === 'command'`).

- `walk.js` builds the `mazes-phase2-session-3` record from live engine state, driven by
  `fields.js`: one table of entries `[wirePath, source, conversion]`. Examples:
  - `['hero.hitPoints', 'u.uhp']`
  - `['hero.alignment.record', 'u.ualign.record']`
  - `['monster.species', 'data', speciesKey]`
- The schema has 248 record types and 1,285 fields, so the table has about 1,300 entries, one
  line each.
- **Collections** (monsters, objects, traps, timers, regions ...) are walked by iterators (an
  estimated 25) over the C chains (`fmon`, `fobj`, `invent`, `level.buriedobjlist`, timer and light
  lists ...). They issue the canonical IDs (`monster:<m_id>`, `object:<o_id>`, `trap:<x>:<y>`
  ...) and `$ref`s (`ids.js`).
- **Other levels** are read with NetHack's own code: the current level is checkpointed
  (`WRITING`) to a scratch file, each other level is brought in with `getlev`, walked and freed,
  and the current one is read back. No RNG is used; this is the path `dorecover` itself takes.
- **Ruleset keys** (species, object types, terrain, enums) come from
  `phase2/state/nethack-5.0.0.json`, matched against the engine's own tables (`mons[].pmnames`,
  `OBJ_NAME`, ...) at load time, so no name table is written by hand. **Owner question 1:**
  reading `phase2/` at run time is allowed by the sandbox (README, judge environment) and costs
  0 bytes. The alternative is a generated table of about 40 KB.
- **Presentation** comes from the restored display state: `drawnGlyphs` from `gg.gbuf`,
  `messageWindow` from the tty message window, and display options.

**Import** (`importLivesnap(record, config?)`).

- **Refusal.** `adapter.js` refuses the record before booting if `config` and the record differ:
  module bytes, order, ids, or launch settings.
- **Boot path.** C patch `p2-import` adds a third start path next to new game and restore, in
  `nethack main`. After options and windows are up, `p2_import_game()` replaces `newgame()`:
  1. `import.js` fills each level with `fields.js` read the other way (`levl`, rooms, monsters,
     objects, traps, engravings, timers, lights, regions ...) and writes it to its level file
     with NetHack's own `savelev(WRITING | FREEING)`;
  2. it does the same for the global part and the current level;
  3. it runs `derivations.json`'s 13 steps in order, each one an engine call (`derive.js`):
     - `object-class-from-type` and `monster-template-from-species` (pointers from indexes);
     - `level-occupancy-indexes` (`level.objects`/`level.monsters` from the chains, as
       `find_lev_obj` and `place_monster` do);
     - `timer-and-light-target-links` (`relink_timers`, `relink_light_sources`);
     - `vision-and-lighting` (`vision_reset`);
     - `presentation` (glyph buffer and message window from `parts.presentation`), and so on.
- **No RNG.** Import draws no core or display RNG; the tests check the RNG log is empty.
- **The first observation** is the restored screen, and the first `parse()` boundary starts a
  fresh history.
- **Validation.** Import must accept the judge's reference saves (`phase2/example/*.livesnap.json`),
  so tests import both kit saves, not only our own exports.

**Size estimate:**

| Part | Size |
|---|---|
| `fields.js` (≈1,300 entries at ≈50 bytes) | 65 KB |
| iterators and IDs | 15 KB |
| walk/import | 10 KB |
| derivations | 6 KB |
| conversions (bitsets, coordinates, time, enums) | 6 KB |
| C patch churn (`p2-import`, a few calls) | ~1 KB |
| **Total** | **≈100 KB** (uncertainty ±30 KB) |

## c) Extension API

**C patch `p2-hooks`.**

- **Hook calls.** One `p2_hook_<event>(...)` call at each place API.md names, 19 events in all.
  API.md cites 185 distinct C lines in all. Each hook names one to a few call sites; the other
  citations are behaviours a hook or operation must match (refusals, RNG order, places in the
  turn). The heaviest files are
  lock.c, allmain.c, monmove.c, do.c, dungeon.c and zap.c.
- **Payloads.** Each call passes C values. `hooks.js` builds the payload (a fresh copy for each
  listener), runs listeners in `config.jsModules` order and registration order, and applies the
  hook's stop rule:
  - first `false`;
  - first `true`;
  - first non-empty string;
  - all.
- **Async.** Hooks whose listeners may prompt (`api.yn`) are blocking in annotations.
- **Fixtures (`fixed`)** need C checks at their own sites:
  - `lift_object`'s Sokoban-boulder refusal point;
  - `can_carry` after `notake`;
  - `meatobj`;
  - `autopick_testobj`.

**Host (`js/adapter/ext/`).**

- `load.js`:
  - validates every `module.json` (exact fields and ranges) and lists all of them;
  - once the selection is final, loads only the enabled modules: each file becomes a
    `data:text/javascript;base64` URL, and relative imports are rewritten bottom-up to the
    dependencies' URLs. A cycle is refused. Nothing names Quendor.
- `api.js` holds the operations: 64 used by Quendor, all those in API.md. Each one calls engine
  functions through one binding module (`makemon`, `mksobj`, `pline`, `teleds`, `goto_level`,
  ...) with the documented RNG behaviour (API.md §6).
- `state.js` holds `api.state` (get/set per module). It is saved in Livesnap under
  `ai.mazesofmenace.phase2.modules.v1` `moduleState` and copied into every history point.
- `des.js` implements `api.des.*` and `api.selection.*` on the transpiled `sp_lev` functions
  themselves. A call pushes its JS arguments onto a Lua stack in the transpiled Lua VM and
  calls `lspo_<name>` / `l_selection_<name>`. NetHack's argument handling, defaults and random
  choices therefore run unchanged, in native RNG order, with no second implementation.

**Module types and NUMMONS / NUM_OBJECTS.**

- API.md: "NetHack's loops over types stop at `NUMMONS` and `NUM_OBJECTS`". The constants stay
  constants for every loop, as in C.
- `types.js` appends module types to `mons[]` and `objects[]` (JS record arrays, which can grow):
  a copy of the `like` record, then the overrides. They are numbered from 383 and 481 in module
  order.
- C patch `p2-types` changes only the sites that must reach module types to a run-time count
  `p2_nummons()` / `p2_numobjects()`:
  - name lookup (`name_to_mon`, wishing's `readobjnam` search, `rnd_otyp_by_namedesc`'s array
    size, `safe_typename`);
  - range checks (`ismnum`);
  - arrays indexed by type (`svm.mvitals`, `objects`' description lists ...), which get a
    capacity constant `NUMMONS + P2_MAXMODTYPES`.
- `mvitals` of module monsters is not in the save format (its loop stops at `NUMMONS`); Livesnap
  carries it in the module extension.

**Sokoban replacement.**

- C patch `p2-dungeon` calls `p2_dungeon_lua(L)` in `init_dungeons()` after `dungeon.lua` has
  been loaded and before its table is read. `mods.js` rewrites the Sokoban entry in that Lua
  table exactly as API.md specifies (base n, entry −1, the module's level names), and NetHack's
  own `init_dungeons()` runs unchanged, so its RNG draws are native.
- In `load_special()`, a level whose name a module builds runs `p2_build_level(name)` (the
  module's builder, with `des.*` bound to that level's `sp_lev` context) instead of a `.lua`
  file.

**The `mods` option and the selector.**

- C patch `p2-mods` adds the string option `mods` to `optlist.h`. Its handler passes the value to
  `p2_mods()`, which applies API.md's parsing (spaces or `+`, case-insensitive ids, `none`) and
  reports errors with the other option errors.
- The `?` module selector at "Shall I pick ..." is a C menu built with the window port's own menu
  calls, so its screens come from tty. Its exact layout is known only from the kit's example
  session. **Risk:** the one trace we have.
- `#version` gets one line per enabled module, "Extensions: Quendor 5", below the banner (patch
  at `doextversion`).

## d) Byte budget

Delta Efficiency = 50 × (262,144 / B)^¼ above 262,144 added bytes. We are at B = 656,272
(39.75).

| Part | Estimate | Running B | Score |
|---|---|---|---|
| Stage 1 (now) | — | 656,272 | 39.75 |
| M0 adapter, observation, boundary hook | 12 KB | 668 K | 39.6 |
| Undo: `history.js` + `p2_*_hist` C (≈250 lines → ≈12 KB JS) + commands/conduct | 28 KB | 696 K | 39.2 |
| Livesnap | 100 KB | 796 K | 37.9 |
| Extension host | 75 KB | 871 K | 37.0 |
| Extension C patches (hook sites, types) | 20 KB | 891 K | 36.8 |

- **Full credit is out of reach.** 262 KB is less than Stage 1's regenerated code alone; js/nh's
  608 KB includes 225 KB from the Lua 5.4.8 → 5.5.1 upgrade in the Phase 2 tree.
- **Sensitivity:** each 50 KB costs about 0.5 points of the 50, while a correctness point is
  worth about (DE + DR)/100 ≈ 0.6 total points. So bytes never justify losing behaviour; they
  only break ties between equal designs.
- **Imports** (decision E, measured): with every multi-name import one name per line, js/nh would
  cost 999,372 bytes instead of 608,242 (+391,130); stay with one line per statement.

## e) Tests

| Part | Test | Exit criterion |
|---|---|---|
| Base | `tools/fuzz` on the Phase 2 recorder (done). Kit recordings through `createSession`/`step`, comparing the observation cells, cursor and phase, using `run-example.mjs`'s comparison. `node --permission` sandbox run | 44/44; fuzz batches 100% |
| Undo, differential | `tools/p2/undo-fuzz.mjs`, using our own engine as the oracle, from fuzz recipes cut into moves at boundaries. Play A B C D E F, `#undo 5` (also `5^Z`, `n5^Z`, `#undo` ×5), then B C G; it must give exactly the screens and RNG of a fresh A B C G, except conduct (`reserved1` +1, the `#conduct` line). Also: undo k then redo k equals no undo; a branch drops the tail; `historyLimit` 1 and 250 overflow; the undo option off; the cancelled-prompt rules; `^Z` inside prompts is a plain key; the terminal phase | 100% on ≥ 500 cases |
| Undo, rules | One test per `UNDO.md` paragraph (counts, number_pad, `0^Z`, Backspace, `#undo 0`, extmenu) | all pass |
| Undo, performance | The judge's workload: warmup, `^R` moves, a counted `^Z` back to the start, `#redo N`. p95 capture and restore, memory growth | capture p95 ≤ 2× our own `^R` time without history (the closest proxy for the reference); restore p95 ≤ 10 ms |
| Livesnap | Export → close → import → continue equals uninterrupted play (screens and RNG). Every export validates against `livesnap.schema.json` (a tools-only 2020-12 validator) and `authority.json`'s invariants. Import of both kit saves, then the example's continuations. Reload rule (export, import, export equal; `parts.presentation` equal). Import draws no RNG | 100% |
| Extension | API.md's worked example (Mirror Box lever) screen by screen. Kit example game 2 (`run-example.mjs`). Quendor play-throughs by the fuzzer with `mods:quendor` (no C reference exists: determinism, no errors, RNG rules of API.md §6). Undo and Livesnap round trips with module state. Sandbox run | example matches; 0 errors |

The undo oracle is our own engine. Undo is defined relative to play, and Base parity already
ties our play to the C.

## f) Order and milestones

| Milestone | Dates | Content | Exit |
|---|---|---|---|
| Approval | Dec 3 | this document | owner |
| **M0 Base adapter** | Dec 3–5 | `adapter.js`, `game.js`, observation from `nomux_buf` (cells, DEC → Unicode, colours, attrs, cursor), phases via `p2_boundary`, rng/turn/animation frames | `run-example.mjs` Base parts; 44/44 kit sessions through `step`; sandbox. **Ask to merge to `main`** so the judge scores Base |
| M1 Undo | Dec 6–11 | history ring, `p2_*_hist`, restore, keys, commands, conduct, undo fuzzer, performance | §e criteria |
| M2 Extension | Dec 4–17 | loader, hooks C patch, api, des/selection, types, Sokoban, mods, selector, `#version` (order per D27; plan below) | the kit example's segment 3 (its Quendor game); worked example |
| M3 Livesnap | Dec 18–28 | import first (12.5 points, independent of export), then export | kit saves imported and continued; round trips 100% |
| M4 Freeze | Dec 29–30 | `REFLECTION.md`, final measurements, last revision before Dec 30 12:00 UTC (4+ judge cycles of margin) | owner |

- **Order by points per effort:** Base (25, nearly free), Undo (25), Livesnap import (12.5), the
  rest of Livesnap and Extension (37.5).
- **If time runs short,** Livesnap export exactness is cut first: its credit needs every one of
  ≈1,300 fields equal.
- Each milestone ends with a report in numbers and a merge request to the owner.

## g) M2 plan: the extension host (2026-12-04)

Owner's rules for this code: hook results have names, js/adapter/ holds no runtime mechanics,
and names are whole words.

- **Where the code goes.**
  - `js/adapter/extensions/`: what a reader asks about. The module listing and its rules, the
    hooks with their named results, the operations, the types, the Sokoban replacement, the
    selector and the `mods` choice.
  - `js/crt/`: the mechanics. Importing a module tree from `data:` URLs, pushing JavaScript
    values onto the transpiled Lua stack for `des.*`, and copying payloads.
  - The C patches call `p2_*` functions as today (`js/adapter/bridge.js`).
- **Named results.** A hook's answer to the C is a named constant, never a bare `true`,
  `false` or number. For example `CommandAnswer.run` / `.veto` / `.handled` for
  `cmd_before`, and `Admission.allow` / `.refuse` for the first-`false` hooks. The C patch
  compares with the same names (`P2_RUN`, `P2_VETO`, ...).
- **Increments**, each checked before the next:
  1. **Listing.** `config.jsModules` and `module.json` validated by API.md's rules. A broken
     module is refused before the game starts, naming the module and the rule. The `mods`
     option then knows the installed modules.
  2. **Loading.** After character creation and before the dungeon is set up, each enabled
     module is imported in order. Then its content, definition and levels are registered,
     `install(api)` runs and its notices are registered. `api.state` and `api.on` work from
     here on.
  3. **Sokoban replacement.** The Lua table rewritten before `init_dungeons()`. Check: the
     startup RNG of the kit example's segment 3, its Quendor game (nine `rn2(1)` before Ludios's `rn2(4)=0`).
  4. **The `?` selector, `#version`, the help notices and the branch names.** Check: the
     screens of segment 3 up to its first command. *Built 2026-12-04* (c-patches 005 to 007):
     segment 3 matches the reference for its first 22 screens and its RNG up to the level
     build (key 22, `F`: colossal-cave). The branch and level names (`displayName`,
     `rulesName`) are shown at every site API.md lists; the internal names stay.
  5. **Level building.** `load_special()` calls the module's `build(api)`, and `des.*` /
     `selection.*` run through the Lua VM's own `lspo_*`: the level's file is a one-line
     stub calling `nh.p2_build(id)`, a C function added to the `nh` table, and the host
     calls the `des` library in that same Lua state (a JavaScript function passed to
     `lua_pushcclosure` is a Lua C function through the existing bridge). Check: the
     example's level screens and RNG. Colossal-cave also needs module types
     (`quendor:visitor_guide`, `quendor:stone_guardian`) and `map_description`, so those
     come with it. *Built 2026-12-04* (c-patches 008 to 011): `map_description` (010: a
     `des` function; `show_glyph` draws the description's look over the square's own
     background; `lookat` gives its text); module objects and monsters (`extensions/
     types.js`, 011): copies of their `like` type with API.md's overrides, appended after
     NetHack's own, drawn with the `like` type's glyph by every glyph macro, found by
     `ismnum()` and the des / wish name lookups; a des spec's module id becomes the type's
     name. Segment 3 matches the reference for 58 of its 67 screens and 2,511 RNG calls,
     through colossal-cave's build and the moves after it, up to the first thing a hook
     changes (the Mirror Box's walls, then the lever prompt at `.`).
     Cost: the glyph macros are expanded inline at about 60 sites (P3 cannot make them
     functions: their `rng` argument is a macro and their bodies draw display RNG), so
     patch 011 rewrites those long lines (+46.7 KB). A P3 rule that lets these macros
     be functions would replace the lines with short calls (left for the delta pass).
  6. **The 19 hook events.** A C patch at each site API.md names.
  7. **The operations**, in the order Quendor's levels need them. Then module types and
     artifacts.
- **Found on the way (Base).** The judge's recorder is built on Linux; ours on macOS named
  another seed device in the options text (`#version`). D37: `tools/p2/recorder-linux-parity.sh`.
- **Tests.**
  - The kit example's segment 3, screen by screen and call by call.
  - API.md's worked example (the Mirror Box lever).
  - A Quendor fuzzer: random play with `mods:quendor`, checked for determinism and no
    errors (no C reference exists).
  - The undo fuzzer with Quendor games, since module state must roll back too.
  - Base must stay 44/44, with `mods:none` as well.

## Open questions for the owner

1. **Reading `phase2/state/nethack-5.0.0.json` at run time** for ruleset keys (0 bytes, sandbox
   allows it), or a generated table (~40 KB)?
2. **Merging to `main` after M0**, so the judge scores Base while the rest is built? Today no
   revision of ours can be scored.
3. **The C patch series location** `transpiler/c-patches/`, applied through a VFS overlay (the
   recorder tree and binary stay untouched)?
4. **Undo restore:** an exact history (the audit plus `p2_*_hist`, as above). Or accept docrt and
   recomputation (smaller, but the probe kept only 4/44 sessions exact)?
