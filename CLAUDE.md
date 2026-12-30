# CLAUDE.md — Teleport Contest Phase 2: NetHack (C f08b2abe) → JavaScript via a hybrid transpiler

This file is the standing brief for Claude Code in this repository. Read it fully before doing
anything. **Part A is Phase 2 (current).** **Part B is the Phase 1 brief, kept as history.** Its
method (B §2), loop rules (B §4) and working conventions (B §6) still apply wherever Part A does
not override them. Its contest facts, dates, scoring, API, sessions and judge table are history.

Owner: Gürbüz Demiroğlu. Goal: **a working port by transpiling, not to win**. Correctness,
generality and a clean, repeatable method matter more than points.

---

# Part A: Phase 2 (current)

## A.1 Status and dates

- **Phase 1 is over.** We finished 100/100 sessions and qualified for Phase 2.
- **Baseline:** Phase 1 commit `8e69e35b2b9c4d262c62e4c7070f360c8aeefddc` (`phase2/FINALISTS.md`
  on `upstream/phase2`). Every scored revision must have it in its history.
- **Dates:**
  - Phase 2 opened 2026-11-29 02:00 UTC and ends **2027-01-01 00:00 UTC**. The last revision
    pushed before then is final, and `REFLECTION.md` has the same deadline.
  - The judge checks new revisions every 8 hours. A revision that cannot load is not ranked.
- **Branch:** work on `phase2`, which was made from `main` with `upstream/phase2` merged in.
  Merge into `main` only after the owner approves.
- **Already in the diff:** `main` carries 3 commits after the baseline (182a6df, c7a1a5a,
  29399c9: readability (e) and its regenerated `js/nh`). Their `js/` changes count in the
  Phase 2 diff.
- **Expired rule:** the Phase 1 leaderboard check at the start of every session (B §7)
  stopped at the Phase 1 freeze.

## A.2 Standing rules (unchanged from Phase 1)

- Commit as `jrqc <gurbuz.demiroglu1@gmail.com>`.
- Never rewrite history or force-push.
- **Never hand-edit generated `js/`.** Change the transpiler, or add a C patch, and regenerate.
- No special-casing of tests, seeds, roles or steps. Fix at the root cause.
- Work on branch `phase2`. Merge into `main` only after the owner approves; ask before any push
  to `main`.

## A.3 Scoring (`phase2/README.md`)

**Total = correctness (0–100) × (Delta Efficiency + Diff Readability) / 100.**

Correctness has four parts of 25 points each:

| Part | What is measured |
|---|---|
| Base | Positional screen parity (cursor and visibility, animation frames in order before each settled screen) in private ordinary sessions on the new C. |
| Extension | The same, with the Quendor module enabled. |
| Livesnap | 12.5 points: semantic comparison of `exportLivesnap()` at marked moments. 12.5 points: import of supplied saves, then matching screens along short continuations. A reload of our own save earns nothing itself, but a failed import stops the session. |
| Undo | 10 points: screen parity on different-decision branches (including redo after a different action). 5 points: undo/redo probes. 10 points: performance. Capture must take at most 2× the reference time, restore at most max(10 ms, 2× reference), and memory limits apply. |

Screen comparison rules:
- Screens are compared positionally, and each excess screen costs one matched screen.
- PRNG calls are logged only as diagnostics and earn no points. An exact RNG match is still the
  prerequisite for screen parity.

**Delta Efficiency (0–50)** counts added bytes in the diff against the baseline:
- **What is measured:** only the paths in `package.json` `"phase2": {"sources": [...]}`, plus
  `phase2-adapter.mjs`. Not measured: `package.json` itself, `phase2/`, `REFLECTION.md` and
  `phase2-participant.json`. Our sources are `["js"]`.
- **How lines are normalized:** comments are stripped, each line is trimmed and runs of
  whitespace are collapsed.
- **How the diff is costed:** a line-level diff is taken. Every added or changed line costs
  its full normalized length + 1, and deletions are free.
- **Score:** up to 262,144 bytes earns 50. Above that, the score is
  50 × (262144 / B)^(1/4).
- **Local check:** `node phase2/score-diff.mjs 8e69e35b2b9c4d262c62e4c7070f360c8aeefddc [REV]`.
  It compares committed revisions only.

**Diff Readability (0–50)** judges how clearly a reader can follow our Livesnap, Undo and
Extension changes. It is measured weekly, and until then a revision is provisionally scored
25.

Consequences for us:
1. The transpiler's regenerated output must stay low-churn against the baseline. A regenerated
   line that differs in any byte pays its full length. Prefer stable emission over cosmetic
   change.
2. New runtime code (adapter, Livesnap, undo, extension host) should be small and easy to read.
   Comments are free, so explain in comments.

## A.4 Judge environment

- **Runtime:** Linux, Node **25.6.0**, a 768 MiB V8 heap, a 1 GiB process-tree RSS limit, a
  64 MiB diagnostic output limit, and **60 s per scored session** (whole session).
- **Disabled:** filesystem writes, network, child processes and worker threads.
- **Reads:** only `phase2.sources`, `phase2-adapter.mjs`, `package.json` and `phase2/` (Node
  `--permission`).
  - `node phase2/run-example.mjs` reproduces this sandbox locally.
  - The transpiled engine (`js/`) boots inside it (checked 2026-11-30).
- **Checkpoints:** `exportLivesnap`, `importLivesnap` and `close` each have a 10 s limit, and an
  exported record is capped at 32 MiB.
- **Process reuse:** the adapter is imported once per worker. Sessions then run one after
  another in the same process and module graph, so no module-level state may survive
  `close()`.
- **Local machine:** Node is v26.5.0 (the judge runs 25.6.0).

## A.5 Adapter contract (`phase2-adapter.mjs` at the repo root)

The full contract is in `phase2/README.md`, `phase2/UNDO.md`, `phase2/extensions/API.md` and
`phase2/state/FIELDS.md` (with `livesnap.schema.json`, `nethack-5.0.0.json`, `authority.json`
and `derivations.json`). In short:

- **Entry points:** `createSession(config, context?)` and `importLivesnap(record, config?,
  context?)`. Each returns `{ session, observation }`.
- **Session methods:**
  - `session.step(key)` returns the observation after that key.
  - `session.exportLivesnap()` works only at `phase === 'command'`.
  - `session.close()` ends the session.
- **`config` fields:**
  - `seed` and `datetime` (`"YYYYMMDDhhmmss"`).
  - `tzOffset`: the minutes to add to the local `datetime` to get UTC.
  - `nethackrc`.
  - `jsModules?`: an array of `[{id, entry, files}]`.
  - `unix_username?`: the account that sysconf `WIZARDS` etc. check. It is never the player
    name.
  - `configfile_path?`: defaults to `/home/rodney/.nethackrc`.
  - `historyLimit?`: 1..250, default 100.
- **`context`:** `{ storage }`, which is localStorage-shaped. It is shared across sequential
  launches in one case, and an import starts with empty storage.
- **`observation`:** `{ phase: 'command'|'prompt'|'terminal', turn, screen, rng,
  animationFrames }`.
  - `screen` is `{ cells: 24×80 of {ch, color, attr}, cursor: {row, col, visible} }`.
  - `color` is `'default'`, 0..255 or `'#rrggbb'`.
  - `attr` bits are 1 inverse, 2 bold and 4 underline.
  - DECgraphics is decoded to Unicode.
  - `rng` holds the core stream only, in the canonical format.
  - Import, undo and redo return `rng: []` and `animationFrames: []`.
- **Extension modules:**
  - Load them from `files` via `data:` URLs.
  - Never hard-code Quendor.
  - `importLivesnap` must refuse a record whose modules or settings do not match `config`.
- **Undo (`phase2/UNDO.md`):**
  - History points are `phase:'command'` boundaries.
  - `^Z` undoes (`^Y` with `number_pad:-1`). `#undo [N]` and `#redo [N]` are also available.
  - The `undo` option is saved as `settings.historyEnabled`.
  - Undo conduct is kept in `conduct.reserved1`.
- **Current state (M2, 2026-12-05):** `phase2-adapter.mjs` re-exports `js/adapter/adapter.js`,
  which plays games key by key (`js/adapter/game.js`, `screen.js`; phases from the C patch
  `transpiler/c-patches/001-p2-boundary.patch`; after a prefix such as `F` the phase is
  `'prompt'`, D36). Each part has one entry module: `js/adapter/undo/index.js`,
  `js/adapter/extensions/index.js`, `js/adapter/livesnap/index.js`.
  - **Undo/redo** (D35): `js/adapter/undo/index.js` (keys, counts, `#undo`/`#redo`, cancel
    rules, conduct) and `js/adapter/undo/state.js`. A point captures the whole module state,
    registered by every module through `$c.statics`, and restores it in place. The C side is
    patch 003 (commands, `#` line hooks, conduct line). Timing: `tools/undo/timing.mjs`. The record
    classes whose arrays hold most of a capture have generated column functions (annotations
    `undoColumns`, D48); add a class there, with its share, if a profile shows its table hot.
    A point keeps its copies as two arrays, `objects[]` and `copies[]`, and only the newest
    capture keeps copyGraph()'s Map (option b, 2026-12-30: seed0360 at historyLimit 250, heap
    after GC 158.2 → 120.9 MiB). Memory: `tools/undo/memory.mjs`.
  - **Undo gate:**
    - `node tools/undo/fuzz.mjs --n 100 --jobs 6`: 700 differential cases in 7 kinds (play,
      deep, meta, opts, saves, special, bones; it compares the port with itself).
    - `node tools/undo/audit.mjs`: the UNDO.md conformance audit (110 checks, one per rule
      and edge case, against the exact observation the spec defines). It verifies our
      reading of UNDO.md. It cannot catch a misreading that the engine and the audit's
      checks share.
    - `node --test tests/phase2/undo.test.mjs`.
    - Diagnosis: `tools/undo/statediff.mjs`; memory: `tools/undo/memory.mjs` (D35's
      historyLimit 250 measurement).
  - **The `mods` option** works (`transpiler/c-patches/002-p2-mods-option.patch`,
    `js/adapter/extensions/mods.js`).
  - **Extension host** (M2, in progress): `js/adapter/extensions/`, C hooks in c-patches 007-016.
  - **Livesnap import** (M3, D42): `js/adapter/livesnap/import.js` restores a record through c-patch
    025 (`main()` imports where it would restore a save file); field tables in
    `js/adapter/livesnap/fields/`. Quendor records import too (the modules and map-descriptions
    extensions, `fields/modules.js`). The tutorial's suspended game (D45), the Planes' bubbles,
    used-up unpaid objects on any level, and display options changed in play (applied by the O
    command's own steps, D46) import too. It refuses (`RangeError`) extension data other than the
    two core extensions, and SYMBOLS overrides that differ from the record's nethackrc (only the
    configuration file sets them).
  - **Livesnap export** (M3, 2026-12-09): `js/adapter/livesnap/export.js`, through
    `session.exportLivesnap()`. Every level: the others are read from their level files with
    `getlev()` inside an undo capture, so the export changes nothing. Message moves come from
    c-patch 027. It refuses two timers with one id (a bones level keeps its dead game's timer ids,
    and FIELDS names a timer by its C id: no record can hold both) and a game whose kept levels
    take more than 6 s to read.
  - **Livesnap checks:** `node tools/livesnap/export-check.mjs [--segment 3]` (both kit records
    export exactly), `node tools/livesnap/import-check.mjs [--segment N]` (the kit's imports and
    continuations), `node tools/livesnap/importdiff.mjs [KIND SEED KEYS --then N] [--segment N]`
    or `importdiff.mjs RECIPE.json - KEYS` (whole engine state of a game against the import of its
    export, then both continued; also: the export changes nothing, and a reload's re-export equals
    the record), `node tools/livesnap/schema-check.mjs [--n 10] [--every 150] [--kinds ...]`
    (exports fuzz and Quendor games along the way and checks each record as the judge validates
    one: the envelope, `livesnap.schema.json`, entity references and the plain authority facts;
    `tools/livesnap/schema.mjs`; the `entities` kind makes traps, timers, light sources, gas clouds
    and worms), `node tools/livesnap/variants.mjs [--kinds ...] [--n 2] [--undo]` (each export
    rewritten in every way the format allows, `tools/livesnap/rewrite.mjs`, must import as the
    record itself does: state, screen, re-export, a 40-key continuation; `--undo` adds the
    import-start undo check). Two live sessions in one process share the engine's state, so a
    test plays one to its end before importing into another (as the judge runs them).
  - `node phase2/run-example.mjs` passes end to end (both exports and both imports).
    Base check: `node tools/p2/adapter-check.mjs [--sandbox] .cache/p2/sessions`.
  - **Browser gates** (the hosted Play page runs the adapter in a browser; a Node-only import
    stops the whole page, as `node:util` did on 2026-12-10):
    - `node tools/p2/browser-imports.mjs`: every import under the sources is relative or `data:`.
    - `node tools/p2/browser-check.mjs`: the kit example in headless Chrome equals Node's,
      observation for observation and export for export (about 3 s). This Mac's shell and Node
      run as x86-64 under Rosetta, so a Chrome started from them would too, about 70 times
      slower; the check starts Chrome as arm64.

## A.6 Reference C, recorder, ground truth

- **Base behavior:** davidbau/NetHack **`f08b2abe387955a52602b0e2e9495f402bd9b703`**, the
  submodule `nethack-c/upstream`. It is 1,197 upstream commits after 5.0.0 plus 45 curated
  fixes (`phase2/BUGFIXES.md`), and the patches in `nethack-c/patches/` apply on top:
  - 001–006: as in Phase 1.
  - 007: visible deviations.
  - 008: portable argument order.
  - 009: port name "Teleport".
  - 010: `fmt_ptr` placeholder.
- **Build:** `bash nethack-c/build-recorder.sh`, then on macOS `bash tools/p2/recorder-linux-parity.sh`
  (D37: the judge's recorder is built on Linux, whose `DEV_RANDOM` the options text names).
  - The patched tree is `nethack-c/recorder/`. The binary and data are in
    `nethack-c/recorder/install/games/lib/nethackdir/`.
  - Lua now lives in the tree at `nhlua/lua` (Phase 1 used `lib/lua-5.4.8`).
  - It also installs a sysconf.
- **Record:** `node scripts/record-session.mjs`. Upstream says a session re-recorded this way
  matches the judge's Base recording.
  - Phase 1's `tools/recorder-env/` (patch 006 pin, realnow DST quirk, homemap) is Phase 1
    history. Check before reusing any of it.
- **Visible build details (README):**
  - `#undo` and `#redo` are in the extended-command table, and the `undo` option exists.
  - `perm_invent` and `perminv_mode` are in the tty options menu.
  - `statuslines:3` clears shrinking conditions.
  - The `shop_keeper()` debug messages are compiled out.
  - The banner reads "Version 5.0.1-0 Teleport Work-in-progress, built May  2 2026 12:00:00."
- **Ground truth:** this C build.
  - Phase 1 `sessions/`, `frozen/score.sh`, Phase 1 RNG ledgers and 5.0.0-pinned tests are no
    longer ground truth and are expected to diverge.
  - The only reference trace in the kit is `phase2/example/session.json` (unscored); every
    scored session is private.
- **Transpiler input:** the transpiler must read the patched tree that the Phase 2 recorder
  builds (`nethack-c/recorder/`, same flags and hints). It must not read Phase 1's
  `tools/recorder-env/build/` tree.
- **Sources of truth:**
  - For rules, API and scoring, `phase2/` documents win over this file.
  - For game behavior, the C source and its recordings win over any document.
  - Point out any difference you find.

## A.7 Phase 2 stages (each triggered by the owner)

| Stage | Content | Status |
|---|---|---|
| 0. Setup | Merge `upstream/phase2` (Phase 2 `nethack-c/` and `scripts/record-session.mjs`, our README); `package.json` `phase2.sources`; stub adapter; `run-example.mjs` under its sandbox; build the recorder; this file | done 2026-11-30 |
| 1. Regenerate and measure | Transpile the new C checkpoint with the Phase 2 recorder tree, then measure and report back. Do not optimize. | done 2026-12-02 |
| 2. Design | `method/phase2-design.md`; owner decisions D27–D33 in `method/decisions.md` | approved 2026-12-02 |
| M0. Base adapter | adapter, observations, phases; merge to `main` once every check passes | 2026-12-02 |
| M1–M4 | Undo → Extension host + Quendor → Livesnap → freeze (`method/phase2-design.md` §f, order per D27) | |

Later stages are defined by the owner. Do not start a later stage without the owner's
go-ahead.

## A.8 Phase 2 judge results

From `https://mazesofmenace.ai/leaderboard/phase2/data.json` (our entry: `teams[]` with
`owner == "jrqc"`; it names the scored `commit`). `history.json` there gives the time of each
run (`ts`) and every team's composite. Add a row when our scored commit or score changes.

- **Parts:** Base, Livesnap, Undo and Extension are points out of 25, with the passing cases
  in parentheses.
- **Delta:** weighted bytes and Delta Efficiency points.
- **Composite:** the judge's total. Readability is provisionally 25 until it is measured.
- **Others:** the range of the other ranked teams on the same run.

| Scored (UTC) | Commit | Base | Livesnap | Undo | Extension | Delta | Composite | Rank | Others | Note |
|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-03 02:10 | `07e7a4c` | 24.47 (102/116) | 0 (0/161) | 0.04 (0/64) | 0 (0/60) | 641,808 B, 39.97 | 15.93 | 9 of 9 | Base 80–116/116 (22.29–25 points); composite 25.14–80.59 (run of 12:53) | M0: Base adapter and the `mods` option; first scored revision; unchanged at the 08:38 and 12:53 runs |
| 2026-12-04 14:26 | `4a49961` | 24.47 (102/116) | 0 (0/161) | 4.85 (30/64) | 0 (0/60) | 677,213 B, 39.44 | 18.90 | 9 of 9 | Base 80–116/116 (22.29–25 points); Undo 25–64/64 (2.02–25 points); composite 27.26–80.62 | M1: undo and redo. The judge publishes no split of Undo into branches, probes and performance. Base unchanged: the mods fix was already in `07e7a4c` |
| 2026-12-04 20:46 | `4a49961` | 24.47 (102/116) | 0 (0/161) | 4.22 (29/64) | 0 (0/60) | 677,213 B, 39.44 | 18.49 | 9 of 9 | Base 80–116/116 (22.29–25 points); Undo 22–63/64 (1.63–24.98 points); composite 33.97–68.50 | Same commit as 14:26, Undo 30→29 cases and 4.85→4.22 with no change of ours: judge variance or a changed case set (serteal's unchanged `3029d70` also went 63→61). `fa59d74`, pushed 20:07, not scored yet |
| 2026-12-05 06:38 | `c79cc2d` | 24.47 (102/116) | 0 (0/161) | 13.44 (44/64) | 17.17 (18/62) | 834,910 B, 37.43 | 28.95 | 9 of 9 | Base 80–116/116 (22.29–25 points); Undo 24–63/64 (1.87–24.98 points); Extension 13–58/62 (16.70–24.95 points); composite 35.66–81.34 | M2 part 1, the first M2 push (map descriptions, module types, hooks part 1, map and movement operations, permuteRectangles): Extension 0 → 18/62 (now 62 cases, 60 before). Undo 29 → 44/64, the first run to score `fa59d74`'s undo work. Base unchanged: `fa59d74`'s /dev/urandom and UTF-8 fixes did not change the 14 failing cases (parked until after Livesnap) |
| 2026-12-05 15:54 | `c79cc2d` | 24.51 (111/125) | 0 (0/161) | 13.52 (44/64) | 17.17 (18/62) | 834,910 B, 37.43 | 29.01 | 9 of 9 | Base 80–125/125 (22.40–25 points); Readability 30.25–59.38 for the 6 measured; composite 32.99–81.68 | Same commit rescored on kit 2.0.0-private.39: Base has 125 cases (116 before), and the 9 new ones pass. Readability was measured on 2026-12-05 05:30: 30.25 (242 of 800 answers right), i.e. 15.13 of 50 points instead of the provisional 25, the lowest measured; it was already in the 06:38 composite. `09a59cd` (pushed 12:07) and `c31c04c` (17:11) not scored yet |
| 2026-12-05 19:30 | `b3e6932` | 24.51 (111/125) | 0 (0/161) | 17.21 (51/64) | 21.03 (32/62) | 876,946 B, 36.97 | 32.69 | 9 of 9 | Base 80–125/125 (22.40–25 points); Undo 24–63/64 (1.90–24.98 points); Extension 6–58/62 (12.52–24.95 points); Livesnap 67–152/161 (9.47–22.50 points); composite 32.99–81.78 | M2 parts 2–4 (`09a59cd`, `c31c04c`, `b3e6932`; the last pushed before the run): Undo 44 → 51/64, Extension 18 → 32/62. Readability still the 15.13 of c79cc2d (status stale: not yet measured for this commit). `2ee1e46` (pushed 20:36) not scored yet |
| 2026-12-06 01:44 | `e834e38` | – | – | – | – | 882,097 B, 36.92 | 32.77 | 9 of 9 | – | From `history.json` only (correctness 62.98, delta 36.92, readability 15.13); `e834e38` (pushed 2026-12-05 21:09) is the last push before the run. Unchanged through the run of 2026-12-08 07:33 |
| 2026-12-08 14:01 | `a0f8e6d` | 24.66 (112/125) | 2.74 (21/161) | 19.76 (52/64) | 21.03 (32/62) | 1,014,091 B, 35.65 | 34.63 | 9 of 9 | Base 80–125/125 (22.40–25 points); Livesnap 67–152/161 (9.47–22.50); Undo 24–63/64 (4.02–24.98); Extension 27–58/62 (19.37–24.95); composite 39.83–81.42 (run of 2026-12-09 07:06) | M3 base-game import: Livesnap 0 → 21/161, the first Livesnap points; Base 111 → 112, Undo 51 → 52 with no change of ours to either. Readability still c79cc2d's 15.13 (status stale). Unchanged at the runs of 12-08 20:23, 12-09 01:16 and 07:06 |
| 2026-12-09 20:57 | `ea27ea7` | – | – | – | – | 1,055,390 B, 35.30 | 42.19 | 7 of 9 | – | From `history.json` only (correctness 83.67, delta 35.30, readability 15.13): M3 Quendor saves and exact export, the first run to score an exporting build |
| 2026-12-10 03:31 | `c24e385` | 24.78 (112/125) | 18.63 (129/161) | 19.72 (52/64) | 21.97 (36/62) | 1,068,824 B, 35.19 | 42.82 | 7 of 9 | Base 80–125/125 (22.40–25 points); Livesnap 67–152/161 (9.47–22.50); Undo 27–63/64 (6.89–24.98); Extension 27–58/62 (19.37–24.95); composite 37.21–81.42 | M3 refusals lifted (player name from the record, Planes, tutorial, display options, bills): Livesnap 21 → 129/161. Extension 32 → 36/62 with no extension change of ours (Quendor imports pass now). Undo unchanged at 52. Readability still c79cc2d's 15.13 (status stale). At the 08:34 run the same scores ranked 8 of 9 (asriniva 37.21 → 42.85) |
| 2026-12-10 15:25 | `a1cf115` | 24.78 (112/125) | 18.63 (129/161) | 19.81 (53/64) | 21.97 (36/62) | 1,052,661 B, 35.32 | 42.97 | 8 of 9 | Base 80–125/125 (22.40–25 points); Livesnap 67–152/161 (9.47–22.50); Undo 31–63/64 (14.19–24.98); Extension 27–58/62 (19.37–24.95); composite 39.98–81.34 (run of 2026-12-11 08:14) | Items 1–4 of 2026-12-10 (bc1cc55: undo table reads, import of a default-valued setting, Livesnap readability) and a1cf115 (tools): Undo 52 → 53/64; Base, Livesnap and Extension unchanged. Readability still c79cc2d's 15.13 (status stale). Unchanged at the runs of 12-10 20:40, 12-11 03:09 and 08:14 (80d52b2, pushed 08:20, not scored yet) |
| 2026-12-11 15:04 | `b31cdca` | 24.78 (112/125) | 18.63 (129/161) | 19.81 (53/64) | 21.97 (36/62) | 1,067,203 B, 35.20 | 42.87 | 8 of 9 | Base 80–125/125 (22.40–25 points); Livesnap 67–152/161 (9.47–22.50); Undo 27–63/64 (11.59–24.98); Extension 27–58/62 (19.37–24.95); composite 39.98–81.36 (run of 2026-12-12 02:53) | Includes 80d52b2 (D47 argument checks kept, D48 undo column functions: capture 4.50 → 2.53 ms, restore 4.75 → 2.70 ms locally), 623ba14 (migration records, heap handles over a redo) and aad9003 (runtime api.des): every part's fraction identical to a1cf115's to 16 digits (Undo 0.7922187822497421), so the 2× undo speed-up earned nothing; composite 42.97 → 42.87 from the delta alone. Readability still c79cc2d's 15.13 (status stale). Unchanged at the runs of 12-11 20:04 and 12-12 02:53 |
| 2026-12-12 14:43 | `38f860b` | – | – | – | – | 1,067,913 B, 35.19 | 46.46 | 7 of 9 | – | From `history.json` only (correctness 86.435, delta 35.19, readability 18.56): packed history screens (02ed53d), correctness 85.185 → 86.435. Readability re-measured: 37.125 (297 of 800 answers), 18.56 of 50 instead of 15.13; the owner read it as marked measured on an earlier revision |
| 2026-12-13 05:23 | `38f860b` | 24.78 (112/125) | 18.63 (129/161) | 20.64 (53/64) | 21.97 (36/62) | 1,067,913 B, 35.19 | 46.24 | 7 of 9 | – | Kit 2.0.0-private.40, same commit: correctness 86.435 → 86.015 (parts as the owner read them; that run's data.json was not kept). Undo 19.81 → 20.64 with the same 53/64 passing (fraction 0.7922 → 0.8254): the packed screens earned 0.83 points of performance credit, so that credit is graded, not all or nothing per workload |
| 2026-12-18 20:10 | `38f860b` | 24.78 (112/125) | 18.63 (129/161) | 20.64 (53/64) | 21.97 (36/62) | 1,067,913 B, 35.19 | 43.77 | 7 of 9 | – | From `history.json`: readability 18.56 → 15.69 (31.375, 251 of 800) with no commit of ours; rank 8 of 9 from the run of 12-19 02:50 |
| 2026-12-27 15:25 | `38f860b` | 24.78 (112/125) | 18.63 (129/161) | 20.64 (53/64) | 21.97 (36/62) | 1,067,913 B, 35.19 | 45.38 | 8 of 9 | Base 80–125/125 (22.37–25 points); Livesnap 67–161/161 (9.47–25); Undo 37–63/64 (14.85–24.98); Extension 27–58/62 (19.37–24.95); composite 33.11–81.40 (run of 2026-12-29 07:30, 10 ranked) | Kit 2.0.0-private.41: readability re-measured on 2026-12-27 14:49 on this exact commit (`basis: exact-commit`): 35.125 (562 of 1,600 answers), 17.56 of 50. A team that pushes after a measurement shows `stale` and keeps its last measured score in the composite. 9 of 10 from the run of 12-28 13:06 (a tenth team ranked). Unchanged through 12-29 07:30 |
| 2026-12-30 19:12 | `5c48afc` | 24.78 (112/125) | 18.63 (129/161) | 22.31 (55/64) | 21.97 (36/62) | 1,068,090 B, 35.19 | 46.26 | 9 of 10 | Base 80–125/125 (22.37–25 points); Livesnap 67–161/161 (9.47–25); Undo 44–63/64 (14.85–24.98); Extension 27–58/62 (19.37–24.95); composite 41.21–83.13 | The final code (D51): rename (D49), Livesnap import fix, undo option (b) (D50). Undo 53 → 55/64, 20.64 → 22.31 (fraction 0.8254 → 0.8922); every other part identical to `38f860b`'s; Delta 35.1942 → 35.1927 (+177 B). Readability `stale`: the composite keeps `38f860b`'s measured 35.125 (17.56). The 13:55 run did not yet see the 12:52 push

---

# Part B: Phase 1 brief (history, frozen 2026-11-29)

Kept as written at the end of Phase 1. Section numbers below refer to Part B. Where Part A
differs, Part A wins.

## 1. The contest

### 1.1 What it is

The Teleport Contest (David Bau, announced 2026-05-06,
<https://davidbau.com/archives/2026/05/06/the_teleport_contest.html>) asks entrants to port
**NetHack 5.0** (released 2026-05-02; about 442,901 lines of C and Lua) to plain JavaScript whose
external behavior is **bit-exact** with the C original: the same PRNG (pseudo-random number
generator) sequence and the same 24×80 terminal screen after every keystroke.

| Resource | Location |
|---|---|
| Announcement post | davidbau.com/archives/2026/05/06/the_teleport_contest.html |
| Contest repo (fork this) | github.com/davidbau/teleport-contest |
| Leaderboard | mazesofmenace.ai/leaderboard/ |
| Session viewer | mazesofmenace.ai/sessions-viewer/ (local copy: `tools/session-viewer/`) |
| Reference C source | github.com/NetHack/NetHack, tag `NetHack-5.0.0_Release`, submodule at `nethack-c/upstream/` |
| Contract details | `docs/API.md` (runSegment API, comparator, sandbox), `docs/PHASES.md` (phases, diff penalty) |

### 1.2 How to participate

1. Fork and clone: `gh repo fork davidbau/teleport-contest --clone --remote`
2. `git submodule update --init` (pulls the NetHack C source into `nethack-c/upstream/`)
3. Set the category: `bash frozen/set-category.sh transpiled` (scoring refuses to run until a
   category is set; ours is **transpiled**: more than 50% of the code is produced by tools from
   the C source).
4. Score locally: `bash frozen/score.sh`. Score one session:
   `node frozen/ps_test_runner.mjs sessions/<name>.session.json`
5. Push to `main`. GitHub Actions on the fork scores the 44 public sessions on every push. The
   official judge auto-discovers forks every **2 hours** and scores the latest commit against
   all **88** sessions (44 public + 44 held-out). There is no other submission step.

### 1.3 Dates (all 00:00 UTC)

| Date | Event |
|---|---|
| 2026-05-06 | Contest opened |
| 2026-11-29 | Phase 1 freeze: judge tags `phase1/<owner>/<sha>`; top 10 qualify for Phase 2 |
| 2026-11-30 | Phase 2 target ("NetHack 5.1") and diff-penalty formula announced |
| 2026-12-31 | Phase 2 deadline |

Everyone may keep submitting after the Phase 1 freeze; only the top 10 compete in Phase 2.
**Our own stages (section 3) are named "Stage", not "Phase", to avoid confusion.**

### 1.4 Scoring

- **One point per step**: a step is an input boundary (each time C's `tty_nhgetch()` blocks for
  a key; the first frame is before any key). A step scores if the 24×80 grid matches exactly:
  character + color + attributes (+ cursor position). Partial sessions earn partial credit.
- Public pool: 11,284 steps. Held-out pool: 10,538 steps. Maximum: **21,822**. (The leaderboard
  data on 2026-11-18 shows different pools: public 44 sessions / 11,405 points, held-out
  **56 sessions / 13,126 points**, 100 sessions in all. Trust the leaderboard.)
- PRNG match is reported as advisory progress only, but it is the prerequisite: one wrong or
  missing RNG call cascades and every later screen diverges.
- Whole-session passes (every screen and RNG call) are the tiebreaker. Cursor is a tiebreaker.
- Animation frames (`await game.animationFrame()` inside the `nh_delay_output()` equivalent) are
  a supplemental `Anim%` column, not part of the ranking.
- Screen comparator (`frozen/screen-decode.mjs`): both sides are decoded to a cell grid, so
  encodings that render the same pixels match. Version banner lines are collapsed; DEC
  line-drawing glyphs are translated; invisible attributes on spaces are ignored, but inverse
  video and underline on spaces count.
- The runner prints human-readable output to stderr and a JSON block after the marker
  `__RESULTS_JSON__` on stdout. Our tooling parses that block.

**Phase 2 scoring** (`docs/PHASES.md`): `final ≈ parity_on_5.1 / (1 + lines_changed_in_js / N)`.
The diff is `git diff phase1/<tag> HEAD -- 'js/**'` (excluding frozen files), summing added and
deleted lines; whitespace-only and comment-only changes are normalized out. **Only `js/` (plus
`package.json`, `index.html`) is judged. Code outside `js/` (our transpiler, annotations,
tooling) never counts toward the diff.** This is the single most important design constraint
for a transpiler: when the C source changes, re-running the transpiler must change as few
`js/` lines as possible (see 2.6).

### 1.5 The API contract (`docs/API.md`)

`js/jsmain.js` must export:

```js
export async function runSegment(input, prevGame = null) → game
// input: { seed, datetime /* "YYYYMMDDHHMMSS" */, nethackrc /* OPTIONS=… text */,
//          moves /* raw key string from the first keystroke, incl. chargen */, storage }
// game:  { getScreens(): string[], getRngLog(): string[], getCursors(): [col,row,vis][],
//          getAnimationFramesByStep?(): {screen,cursor}[][] }
```

- A session is one or more segments (save/restore, chained `#quit`/new game, bones). The harness
  calls `runSegment` once per segment and concatenates per-segment outputs itself. Each returned
  game reports **only its own segment**.
- **`docs/API.md` is wrong about `prevGame`** (and README.md implies the same): it says each
  segment gets the previous segment's `game`. The judge's runner (`frozen/ps_test_runner.mjs`,
  `runSession`) calls `runSegment(input)` with **no `prevGame`**, and `input` has only `seed`,
  `datetime`, `nethackrc`, `moves`, `storage`. Never use `prevGame` to tell a first segment from
  a later one, and carry no cross-segment state except through `input.storage`. (Found
  2026-11-18: emptying the record file when `prevGame` was null broke seed0030 under the judge.)
- Cross-segment state (save files, bones, the record file) goes through `input.storage`
  (Web-Storage-shaped; the same instance for every segment of a session) via the frozen
  `js/storage.js` VFS (`vfsReadFile` / `vfsWriteFile` / `vfsDeleteFile` / `vfsListFiles`).
- RNG log entries are exactly `rn2(N)=M`, `rnd(N)=M`, `rn1(N,B)=M`, `rnl(N)=M`, `rne(N)=M`,
  `rnz(N)=M`, `d(N,B)=M`, compared positionally. The C recordings carry `@ caller(file:line)`
  tags; **never put those in `getRngLog()`** (keep a separate debug log, see 4.2).
- NetHack has **two PRNG streams** (two ISAAC64 states in `rnd.c`): **core** and **display**
  (hallucination; logged separately via `NETHACK_RNGLOG_DISP`, not part of the session RNG
  logs). Both must be reproduced in the right order with the right values. The contest README
  speaks of three contexts, but the C source shows that Lua special-level scripts have no
  stream of their own: `dat/nhlib.lua` replaces `math.random` with a shim that calls `nh.rn2` /
  `nh.random`, i.e. the **core** RNG. Patch 004 ("Lua context") only tags those core calls with
  the Lua source location (`@ random src=nhlib.lua:8 ...`). Lua's own xoshiro `math.random` is
  seeded but never used by the scripts. (Verified in Stage 1; see
  `transpiler/out/stage1-findings.md`.)
- Recorded screens/RNG are never passed in. 900-second wall-clock limit per session.

### 1.6 Rules and hard constraints

| Constraint | Consequence for us |
|---|---|
| Plain ES6 modules, run as-is in Node 22+ and Chrome, **no build step** | The transpiler runs offline; we commit its generated JS into `js/`. |
| **No WASM**, no network, no filesystem, no threads, no native addons | The "Emscripten-like" part must be pure JS (typed arrays/`DataView`), not WebAssembly. Game data files and `.lua` scripts must be embedded into JS modules. |
| Frozen files `js/isaac64.js`, `js/terminal.js`, `js/storage.js` (copies in `frozen/`) are overlaid by the judge | Never edit them. Import and use them. `rng.js` may be replaced but must use `isaac64.js` and the exact log format. |
| Sandbox: Node `--permission`, read-only access to the fork, no `child_process` | No runtime tricks; everything happens in-process. |
| Port faithfully, **including bugs** | The transpiler must preserve C semantics, never "fix" behavior. |
| All forks are public | Method, prompts and harness are visible. That is intended. |

### 1.7 The C reference build (`nethack-c/`)

- `nethack-c/build-recorder.sh` applies the patches in `nethack-c/patches/` (001 seed + fixed
  datetime, 002 deterministic/stable `qsort`, 003–005 RNG logging: core, Lua call-site tags
  on the core stream, display, 006 deterministic 24×80 capture) and builds the recorder with **clang** (needs
  `clang`, `make`, `bison`, `flex`). Env vars: `NETHACK_SEED`, `NETHACK_FIXED_DATETIME`,
  `NETHACK_RNGLOG`, `NETHACK_RNGLOG_DISP`, `HACKDIR`.
- **That build alone does not reproduce the sessions.** It installs no `sysconf` (the game
  refuses to start), the HEAD version of patch 006 fails seed0013, the recorder's `time()`
  leaks the real clock's DST flag (2.4, Time), and `scripts/record-session.mjs` drops the last
  step at random and leaves lock files between segments. Use the reference environment
  instead: `bash tools/recorder-env/build-reference.sh`, then
  `node tools/recorder-env/verify-rerecord.mjs` (44/44 byte-identical) and
  `tools/recorder-env/record-session.mjs` for our own recordings. Details:
  `tools/recorder-env/README.md`. `nethack-c/` and `scripts/` stay unmodified.
- **Why clang:** C argument evaluation order is unspecified. Clang evaluates left to right (like
  JS); gcc right to left. `d(rn2(5), rn2(3))` consumes RNG in a different order under gcc. The
  transpiler must preserve **clang's** evaluation order everywhere, and the same for any other
  unspecified behavior clang resolves a particular way.
- The transpiler must see the **same preprocessed source** as the recorder: the same `#define`s,
  hints file, config headers and patches. Port the patched tree, not raw upstream.
- `scripts/record-session.mjs` re-records a session from a recipe using the recorder binary. We
  use it to record our own targeted sessions (4.4).
- Session files (`sessions/*.session.json`, v5): `segments[] → {seed, datetime, nethackrc,
  moves, steps[] → {key, rng[] (with "@ caller(file:line)"), screen, cursor,
  animation_frames?}}`. The C caller tags tell us exactly which C function made each RNG call.
  That is the backbone of our debugging tools.

### 1.8 Bau's lessons (from the post; treat as rules)

1. **Be skeptical.** His agents invented a confident but false explanation ("sparse boundary
   frames" in `replay_core.js`) for failing tests. The real bug was async/await not wired
   correctly for waiting on input. Agents resisted removing workarounds because removal exposed
   real bugs. If an explanation needs a special mechanism, assume it is wrong until proven.
2. **Strategy over stats.** Progress stalled for weeks on a few failing sessions while agents
   padded results with easy new tests. Fix architectural root causes first; write tests that
   break a long-term problem into short-term ones.
3. **Invest in tooling** for humans and agents to understand code and game state.
4. **Restart when contaminated.** He discarded more than 200,000 lines because wrong async
   assumptions had spread into comments, names and architecture. For us, the equivalent is that
   generated code is disposable: fix the transpiler and regenerate.

---

## 2. Our approach: hybrid transpiler (C → readable JS + byte-level fallback)

We are **not** building on Bau's skeleton game logic this iteration (`js/fastforward.js`,
`js/mklev.js`, etc. are discarded). We keep only what the contract requires: the frozen files,
the `runSegment` contract and the RNG log format. Everything else in `js/` is generated by our
transpiler or is a small, tracked hand-written runtime. Bau's `js/jsmain.js` and `js/rng.js` may
be read and partly reused as a reference for the API glue and the exact RNG log format.

### 2.1 Core idea

| Part of the C code | Translation |
|---|---|
| Code that uses structs through field names, arrays by index, plain control flow (the vast majority) | **Readable JS**: one JS module per C file, same function names and order, structs as objects/classes. |
| Code that treats memory as raw bytes (unions, pointer casts between types, `memcpy`/`fwrite`/`fread` of structs, `sizeof`-dependent logic, cross-object pointer arithmetic) | **Emscripten-like fallback in pure JS**: affected data types live in a flat byte heap (`ArrayBuffer` + `DataView`/typed arrays) with C-exact layout. |
| Readable code that touches a heap-backed type | Goes through **generated accessor wrappers** (getters/setters on a class), so the code still reads `mon.mhp -= 3` while the single copy lives in the heap. |

**The one-copy rule:** a data type has exactly one representation. If any code treats a type
as bytes, every instance of that type lives in the heap and all readable code reaches it
through wrappers. Never keep an object copy and a byte copy of the same data. The decision is
**per data type, not per function**, and it propagates: a heap-backed struct pointing to
another struct may force that struct into the heap too. Iterate to a fixed point.

### 2.2 Unsafe-pattern analysis (automatic)

Before generating code, the transpiler runs an analysis over the clang AST (abstract syntax
tree) that:

1. Finds raw-memory operations: unions; casts between unrelated pointer types; `void*` /
   `genericptr_t` round trips; `memcpy`/`memmove`/`memset`/`memcmp` on structs; `fwrite`/
   `fread`/`bwrite`/`mread`-style I/O of structs; `sizeof`/`offsetof` used in logic; pointer
   subtraction/comparison across objects; pointer arithmetic beyond a single array.
2. Marks the affected struct types heap-backed, propagates marks to a fixed point, and marks the
   functions that need byte-level code.
3. Writes a report (`transpiler/out/unsafe-report.md`): each site, file:line, pattern, the
   resulting decision, and how far marks propagated.

The analysis is **conservative**: when it cannot prove a type is safe, it marks it heap-backed.
Correctness never depends on human review; review only removes marks to regain readability.

### 2.3 Annotations ("decorator-like" pattern)

Decisions are recorded in a **side file**, not in the C source and not as JS decorators (JS
decorators are not part of ES6/Node 22 without a build step, and the output must not depend on
them). Proposed file: `transpiler/annotations.yaml` (format decided in Stage 1), keyed by C
names so it survives C version changes:

```yaml
types:
  monst:   { repr: object }          # override: proven safe after hand-rewriting savemon()
  obj:     { repr: heap }            # touched by byte-level save code
functions:
  savemon: { handwritten: js/hand/save.js }   # escape hatch, keep rare
  tty_nhgetch: { blocking: true }             # async root
pointers:
  "genericptr_t@restore.c:123": { points_to: obj }
```

Rules:
- The analyzer produces defaults; annotations **override**. A checker fails the build on any
  unsafe site that has no decision (default or explicit), and on stale annotations whose C name
  no longer exists.
- Hand-written replacements (`js/hand/`) are a last resort, listed in annotations, each with a
  comment linking the C function. Track their total line count; it should stay small.
- Agents never decide data representation ad hoc in generated code. Representation lives in the
  annotation file and the analyzer only.

### 2.4 C semantics the runtime must get exactly right

All semantic-gap handling lives in one hand-written, heavily tested runtime (`js/crt/` or
similar). Generated code calls helpers and never re-implements semantics inline.

| Area | Requirement |
|---|---|
| Data model | Match the recorder's ABI (LP64 on Linux/macOS: `int` 32, `long` 64, pointers 64). `sizeof` and struct layout/padding must equal clang's for heap-backed types. |
| Integers | Exact C arithmetic: truncating division and `%`, unsigned wraparound, integer promotions, signed/unsigned `char`, shifts, 64-bit via `BigInt` only where needed (performance). |
| Evaluation order | Left to right, matching clang (side effects in arguments and operands). |
| Structs | Assignment and pass-by-value **copy**; object references must never alias where C copies. |
| Strings | `char` arrays with NUL terminator semantics; `strcpy`/`strcat`/`strncpy`/`sprintf` into buffers must behave like C (including truncation). |
| Formatting | `sprintf`/`snprintf` must be byte-exact for every format NetHack uses (`%d %ld %s %-10s %c %x %5.2f …`). Screens depend on it. |
| Control flow | `goto`, `switch` fall-through, `setjmp`/`longjmp` (as exceptions) translated mechanically. |
| Sorting | Patch 002 (`nh_deterministic_qsort`, `src/hacklib.c`) is a wrapper, not an algorithm: it sorts an index array with **Darwin libc `qsort`**, breaking ties by original index (stable). The runtime must reproduce **Darwin's `qsort` exactly** (never JS `Array.sort`), because comparator call order is observable: `sortloot_cmp` can consume core RNG (`observe_object → discover_object → exercise → rn2`, `xname → tin_variety → rn2`, `wipeout_text → rn2`). The other 13 comparators reach no RNG. Verify by logging comparator call sequences against native C. |
| Time | `time()`/`localtime()` must use the segment's pinned `datetime` (moon phase, Friday 13th, shopkeeper greetings) in `TZ=America/New_York`. Quirk to reproduce: patch 001's `time_from_yyyymmddhhmmss()` copies the recording machine's *real* `struct tm` (incl. `tm_isdst`) before `mktime()`; the official recordings were made in US daylight time, so the pinned time behaves as `mktime` with `tm_isdst=1` (a winter date's local hour comes out one hour earlier, e.g. 12:00 → 11:00). |
| Recorder environment | Strings that come from the recording machine are documented constants (`docs/recording-environment.md`, contest issues #16/#17; davidbau: hard-coding them is legitimate): `HOME=/Users/davidbau/git/mazesofmenace/teleport/maud/test/comparison/c-harness/results` (config file shown as `$HOME/.nethackrc`, wrapped at column 80, e.g. seed2200 step 158), `TERM=xterm-256color`, `TZ=America/New_York`, Darwin libc behavior. Keep them in one runtime module, never scattered in generated code. |
| libc | Implement only the libc subset NetHack actually calls; the Stage 1 inventory lists it. |

### 2.5 Async input (the problem that sank Bau's first attempt)

C blocks in `tty_nhgetch()`; JS must `await`. The transpiler computes the **async set**
automatically from the call graph: every function that can transitively reach a blocking root
(`tty_nhgetch`, and others the investigation finds, e.g. `--More--` waits, `getlin`,
`yn_function`, `nh_delay_output` for animation frames) is emitted `async`, and every call to it
becomes `await`. Calls through function pointers (e.g. the window-procs table) must be handled
conservatively. Screen capture happens immediately before each blocking key read, mirroring the
recorder. Never hand-patch async behavior in generated code.

### 2.6 Output stability (Phase 2 readiness)

Generated `js/` must be **deterministic and low-churn**:
- Same input → byte-identical output (test this).
- One JS file per C file, functions in source order, C names preserved. No global counters,
  hashes or traversal-order-dependent names in identifiers.
- Struct layouts and offsets as named constants in one place per struct, so a changed struct
  does not ripple through every file.
- No cross-file inlining or whole-program renumbering.
- Optionally carry C comments/line markers into the output (comment-only changes are free in
  the diff).

### 2.7 Lua

NetHack 5.0 runs special levels and dungeon descriptions through Lua; their randomness goes
through the core RNG (1.5). **Source (answered in Stage 1):** NetHack 5.0 uses **Lua 5.4.8**,
not vendored in the repo: the build downloads it (`make fetch-lua`) into `lib/lua-5.4.8/` and
builds `liblua.a` (32 files: core + standard libraries, `-O2 -DLUA_COMPAT_5_3
-DLUA_USE_MACOSX`). The open question is whether to **transpile the
Lua interpreter's C source with the same transpiler** (preferred: one method, faithful
semantics) and embed the `.lua` scripts as string data, versus an existing JS Lua
implementation (riskier: subtle semantic and RNG-order differences).

---

## 3. Staged workflow

| Stage | Who triggers | Output | Done when |
|---|---|---|---|
| **1. Investigate and design** | Owner asks | `method/design.md` | Design reviewed and approved by the owner |
| **2. Implement the transpiler** | Owner asks after approval | `transpiler/` + runtime + tooling | Transpiler unit/differential tests green; full NetHack transpiles without errors |
| **3. Run and iterate** | Owner asks | Generated `js/`, scores | Automated loop running; score climbing; no regressions |

Do not start a later stage without the owner's go-ahead.

### Stage 1: investigate the code, then write `method/design.md`

Investigate with tools, not by reading 443k lines end to end:

1. **Set up:** init the submodule, build the recorder (`nethack-c/build-recorder.sh`; in
   practice `tools/recorder-env/build-reference.sh`, see 1.7), record the exact clang command
   lines/defines used, and confirm the public sessions re-record byte-equal
   (`tools/recorder-env/verify-rerecord.mjs`). Done in Stage 1: 44/44.
2. **Inventory** (clang AST queries, script it and save outputs under `transpiler/out/`):
   - Files and line counts per directory (C vs Lua vs generated/data).
   - Counts and locations of every hard pattern from 2.2, plus `goto`, `setjmp`/`longjmp`,
     varargs, function pointers, bit-fields, `static` locals, global state, macros that expand
     to statements or declarations.
   - The libc and system calls actually used.
   - The call graph from `main`/`moveloop` to every blocking input function; size of the async set.
   - Every runtime data file the game opens and how it is generated (`makedefs`, Lua files).
   - Every PRNG call site per stream (core, display), plus Lua-script call sites.
3. **Hotspots:** group the unsafe sites by file and type. Read only those closely and propose a
   decision for each (auto-object, heap-backed, hand rewrite).
4. **Write `method/design.md`** containing at least:
   - Inventory summary tables and the hotspot list, with the propagated heap-backed type set and
     its size (the key feasibility number).
   - Implementation language and front end (e.g. libclang/`clang -Xclang -ast-dump=json` from
     Node or Python), with reasoning.
   - Memory model: object representation, pointer representation (object reference, array +
     index, heap address), and the boundary between object and heap worlds.
   - Translation rules per C construct; runtime/libc plan; async plan; Lua plan; data-file
     embedding plan; output layout under `js/` and how `jsmain.js`/`rng.js` glue it to the API.
   - Annotation file format and checker.
   - Test tooling plan (section 4) and the iteration loop.
   - Performance estimate against the 900-second session limit.
   - Risks, open questions for the owner, and a milestone plan with measurable exit criteria
     (e.g. "chargen screens match for all sessions").
   - An honest feasibility verdict. If the numbers say a pure transpiler is unrealistic, say so
     and propose the fallback.

### Stage 2: implement the transpiler

Build in this order, test-first: front end → analysis and annotations checker → runtime/libc
with differential tests → per-construct code generation with golden and differential tests →
async transform → whole-program emit → glue (`jsmain.js`, `rng.js` with the core and display streams and Lua call-site tags, data
embedding) → test tooling from section 4.

### Stage 3: run, test, improve (automated loop)

```
transpile → static checks → transpiler test suite → score → triage first divergences
     ↑                                                                  │
     └──────────────── fix the transpiler / runtime / annotations ──────┘
```

---

## 4. Test tooling (automated)

All tools live outside `js/` (e.g. `tools/` and `transpiler/`) and run headless from one entry
point (e.g. `npm run loop` / `node tools/loop.mjs`). Every run writes machine-readable results
to `results/<timestamp>/` and a short human summary.

| # | Tool | What it does |
|---|---|---|
| 4.1 | **Score runner** | Runs `frozen/score.sh` (overlays frozen files first), parses `__RESULTS_JSON__`, stores per-session screen/RNG scores, diffs against the previous run, and flags **any regression** loudly. |
| 4.2 | **First-divergence triage** | For each failing session: first mismatching RNG index, the C caller `func(file:line)` from the recording, the JS-side caller from our separate debug log (generated code knows its C origin), the last N matching calls for context, and the first mismatching screen step. Output groups failures by C function, so one root cause shows up as one item. |
| 4.3 | **Screen diff** | Uses `frozen/screen-decode.mjs` to print a cell-level diff (char/color/attr/cursor) of C vs JS at a given step. Works with `tools/session-viewer/`. |
| 4.4 | **Targeted session recorder** | Wraps `scripts/record-session.mjs` to record short sessions that exercise a specific subsystem or a hotspot, so failures can be isolated. These form our own extra test set (separate from `sessions/`). |
| 4.5 | **Transpiler differential tests** | A corpus of small C programs (one per construct and per hotspot pattern; plus extracted NetHack functions where feasible). Compile with clang and run natively; transpile and run in Node; compare output byte for byte. Includes integer-semantics and `sprintf` fuzzing against native C. |
| 4.6 | **Runtime unit tests** | `crt` helpers (integer ops, string functions, `qsort` from patch 002, time) tested against native results. |
| 4.7 | **Determinism and churn check** | Transpile twice and require byte-identical output. Report `git diff --numstat -- js/` against a baseline tag, to watch Phase-2-style churn. |
| 4.8 | **Annotation checker** | Fails on unsafe sites without a decision and on stale annotations. |
| 4.9 | **Static checks** | `node --check` on every generated file; import graph resolves; no forbidden APIs (`fs`, `child_process`, network, `WebAssembly`); frozen files untouched. |
| 4.10 | **Performance check** | Per-session wall time against the 900 s limit, with headroom. |

### Loop rules

- **Never hand-edit generated files in `js/`.** Fix the transpiler, the runtime or an
  annotation, then regenerate. Hand-written code is only allowed in the runtime and in the
  listed `js/hand/` escape hatches.
- **No special-casing sessions, seeds, roles or steps**, and no tables of expected values. Any
  such fix will fail on held-out sessions.
- **Root cause first:** fix the earliest divergence of the most-blocking C function before
  anything downstream. Do not chase easy screens.
- **No regressions:** a change that raises one session but lowers another is rejected unless the
  owner approves.
- **Skepticism (Bau's lesson 1):** if a proposed fix needs a new special mechanism to explain the
  data, stop and look for the simpler underlying bug.
- Keep a short `results/LOG.md`: date, change, score delta, root cause found.

---

## 5. Repository layout (target)

```
CLAUDE.md                 ← this file
METHODS.md                ← how the port was made (summary for readers)
method/                   ← method documents (NOT judged)
  design.md               ← Stage 1 output, with implementation updates (section 14)
  decisions.md            ← every lasting decision, with date and reason
  postmortem.md, trap-audit.md, readability-plan.md
transpiler/               ← transpiler source, annotations, analyzer (NOT judged)
  annotations.yaml
  out/                    ← inventory, unsafe report, call graphs
tools/                    ← test loop, triage, screen diff, recorders (NOT judged)
tests/                    ← C differential corpus, runtime tests (NOT judged)
results/                  ← per-run results + LOG.md (NOT judged)
js/                       ← judged: generated modules + runtime + glue + frozen files
  jsmain.js, rng.js       ← glue to the contest API
  crt/                    ← hand-written C runtime (semantics helpers, libc subset)
  hand/                   ← rare hand-written overrides, each listed in annotations
  isaac64.js, terminal.js, storage.js   ← FROZEN, never edit
frozen/, sessions/, nethack-c/, docs/   ← contest-provided; do not modify
```

## 6. Working conventions for Claude Code

- **Sources of truth.** Contest rules, API and scoring come from the repo's `README.md`,
  `docs/API.md`, `docs/PHASES.md` and `docs/recording-environment.md`: if this file and those
  disagree on rules or the API, those win. **Game behavior** (what the C program actually
  does: RNG streams, call order, screens) is decided by the **C source** (the patched tree
  the reference recorder builds) and the recordings it reproduces: if the docs describe
  behavior differently from the code, the code wins. Either way, point out the difference.
- When unsure about C behavior, write a tiny C test, compile it with clang, and check. Don't guess.
- Commit in small steps with clear messages. Keep generated `js/` in separate commits from
  transpiler changes so diffs stay reviewable.
- Report progress as numbers (screens matched, RNG %, sessions passed, regressions) plus the top
  root causes. No claims of "fixed" without a score run.
- Ask the owner before: changing the overall approach, adding hand-written overrides beyond a
  few, deleting large parts of the transpiler, or pushing to `main`.

## 7. Judge results

The official judge's scores for this fork, from the leaderboard data
(`https://mazesofmenace.ai/leaderboard/data.json`, our entry `name == "jrqc"`). Until the
Phase 1 freeze (2026-11-29 00:00 UTC), check it after every judge run (about every 2 hours)
and add a row **only when the score or the scored commit changed**. The judge does not
publish the commit it scored: the commit column is the latest commit on `origin/main` pushed
before `lastScored`, from `results/PUSHES.md` (every push with its UTC time and step; append a row after each push). Unmatched = maximum points − points (public + held-out). Screen % and
PRNG % are given as public / held-out, as the leaderboard reports them. Rank is by total
points (public + held-out) within the `transpiled` category.

**Rule: at the start of every session** (no timers, no background polling), fetch the
leaderboard data, compare our entry with the last row below, and add a row if the score or the
scored commit changed. Do this until the Phase 1 freeze (2026-11-29 00:00 UTC).

**Playability.** `frozen/playability_runner.mjs` and the leaderboard page say the limit is
**5 ms/move**; the judge's data records `threshold_ms_per_move: 25` for every team (seen
2026-11-19). Hold ourselves to 5 ms **as measured by the judge**, whose machine measured
6.9 ms where ours measured 2.0 (about 3.4× slower): keep the local figure under about 1.4 ms.

| Scored (UTC) | Commit | Public | Held-out | Unmatched (pub + held) | Screen % (pub / held) | PRNG % (pub / held) | Rank (transpiled) | Note |
|---|---|---|---|---|---|---|---|---|
| 2026-11-19 00:50 | `9e66cf2` | 44/44 | 52/56 | 0 + 1,117 | 100 / 91.49 | 100 / 93.37 | 4 of 7 | First judged transpiled build (previous scored commit was the template skeleton: 15 points); analysis in `method/postmortem.md` |
| 2026-11-19 06:40 | `5a185bd` | 44/44 | 55/56 | 0 + 700 | 100 / 94.67 | 100 / 96.39 | 4 of 6 | F1 capture buffer + F2 regex: held-out +417 points, 3 more sessions pass; one held-out session still loses ~700 steps. Playability 6.88 ms/move on the judge |
| 2026-11-19 18:34 | `f63c072` | 44/44 | 56/56 | 0 + 0 | 100 / 100 | 100 / 100 | 1 (tied with 2 others) of 6 | F20 blank screens, traps A/B (one-past pointer on a lone record, stale save-file pointer), trap audit, fuzzing: every session passes, 24,531/24,531 points. Playability 6.57 ms/move on the judge |
| 2026-11-22 18:29 | `8a5bfb6` | 44/44 | 56/56 | 0 + 0 | 100 / 100 | 100 / 100 | 1 (tied with 2 others) of 6 | Docs-only commit (METHODS.md, method/); js/ changes comment-only. Judge startup 2,103 ms, playability 4.94 ms/move |
| 2026-11-23 12:35 | `a17eef9` | 44/44 | 56/56 | 0 + 0 | 100 / 100 | 100 / 100 | 1 (tied with 2 others) of 6 | Readability P1-P2c-2 (RNG tags, named constants, macros as functions, table literals, constant namespaces): still every point. Playability 5.35 ms/move on the judge (4.94 before; local 2.0-2.5 in both builds) |
| 2026-11-23 18:34 | `e321f99` | 44/44 | 56/56 | 0 + 0 | 100 / 100 | 100 / 100 | 1 (tied with 2 others) of 6 | Readability P4, fortify names, JSDoc, pointer comparisons: still every point. Playability 7.26 ms/move on the judge (5.35 before; local 2.07 in this build); judge speed fit 3,166 ms startup + 4.31 ms/turn |
