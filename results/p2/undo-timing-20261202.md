# Undo feasibility timing (Phase 2 Stage 1.4, 2026-12-02)

**Question (owner, 2026-12-02).** How long do NetHack's own save path in write-only mode
(checkpoint: current level plus game state, nothing freed) and the matching restore take at
command boundaries, compared with the time of a move? Undo's performance points allow 2x the
reference capture time and max(10 ms, 2x the reference restore time) (`phase2/UNDO.md`).

**Method.** `tools/p2/undo-probe/`:
- `probe.patch` adds three C functions, transpiled into a scratch engine by `build.sh`:
  - `probe_capture` is `save_currentstate()`'s write-only checkpoint: `savegamestate` plus
    `savelev` of the current level, mode `WRITING`, into one level file;
  - `probe_free` releases the current level and the game state with the save code's freeing
    paths, as `freedynamicdata` does;
  - `probe_restore` reads them back with `restgamestate` and `getlev` (`REST_CURRENT_LEVEL`),
    then does dorecover's display tail (`reset_glyphmap`, `vision_reset`, `docrt`), with no
    welcome and no other levels.
- `timing.mjs` replays the 44 public recipes recorded by the kit (`.cache/p2/sessions`) and,
  at every top-level command boundary, runs the probe. A boundary is a key read with `parse()`
  under `rhack()` on the stack; it includes reads of a count's digits, about 1 in 6.
- Each session ends with 30 `^R` moves, the judge's timed workload.
- The probe file is kept out of storage. The first sample, which flushes it, is excluded.
- Three runs, one after another on an otherwise idle machine (Apple Silicon, Node 26.5):
  `none`, `capture` (capture at every boundary), and `restore` (capture, free and restore at
  every boundary).

## Results

Engine time without probes (`none`):

| Measure | n | median | p95 |
|---|---|---|---|
| per key | 11,337 | 0.32 ms | 4.47 ms |
| per move (boundary to boundary) | 5,304 | 0.58 ms | 11.57 ms |
| `^R` move | 930 | 1.83 ms | 4.89 ms |

Probes:

| Measure | n | median | p95 | max |
|---|---|---|---|---|
| capture (level + game state, write-only) | 6,223 | **5.31 ms** | **7.24 ms** | 18.9 ms |
| capture size | 6,223 | 68.9 KiB | 87.5 KiB | 180 KiB |
| free (save code, `FREEING` only) | 5,937 | 0.12 ms | 0.21 ms | 6.5 ms |
| restore (game state + level + display) | 5,937 | **14.4 ms** | **18.9 ms** | 67.7 ms |

- **Capture is side-effect free.** With a capture at every boundary, all 44 sessions still
  match every screen and RNG call (11,405/11,405 screens).
- **A plain restore is not faithful.** With free, restore and `docrt` at every boundary, only
  4 of 44 sessions keep every screen (3,688/11,356 screens). The first loss (seed0002, step 48)
  is a map and status line left blank. What the save format does not hold (the tty windows,
  the screen model, the glyph buffer, among others; see `method/phase2-design.md`) has to be
  part of a history point.
- **Where restore time goes** (CPU profile of one session): `reset_glyphmap`,
  `reglyph_darkroom` and their callees take about 45%. An undo that stays on one level can skip
  that step or copy the glyph map instead.

## Against the allowances

- **Capture.** The judge times forward `^R` moves with history on. With a capture at every
  boundary, ours would be about 1.8 + 5.3 = 7.1 ms median, against twice the reference's
  `^R` move time. That reference time is unknown, so the full-credit line is unknown.
- **Restore.** The full-credit line is at least 10 ms. 14.4 ms is above it before any
  optimization, and about 8 ms once the glyph map rebuild is skipped.
- **Memory.** 69 KiB per history point; 100 points take about 7 MiB.
