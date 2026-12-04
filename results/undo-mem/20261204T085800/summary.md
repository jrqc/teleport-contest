# Undo memory at historyLimit 250 (2026-12-04)

Owner's request: run a long session at historyLimit 250 under the judge's limits
(`node --max-old-space-size=768`) and report the heap and RSS peaks.

**Machine.** This Mac runs an x86_64 Node (v26.5.0) under Rosetta on an Apple M2, so
its resident size includes Rosetta's translation caches (110–150 MiB), which a Linux judge
does not have. Linux RSS is not measured. The judge runs Node 25.6.0.

**Tool.** `node --expose-gc --max-old-space-size=768 tools/undo/memory.mjs SESSION [--limit 250] [--no-capture]`

## One session

seed4500-knight-coverage (1,813 keys, the longest one-segment kit session), historyLimit 250,
then 250 `^R`, `250^Z` and `#redo 250`.

| | Capture on | Capture off (history keeps no state) |
|---|---|---|
| Peak RSS (`/usr/bin/time -l`) | 785–801 MiB | 580 MiB |
| Peak heap used | 326–334 MiB | 179 MiB |
| Peak heap size | 394 MiB | 221 MiB |
| Heap used after GC, end | 198 MiB | 119 MiB |
| RSS growth over 250 `^R` | 26–34 MiB | 5 MiB |

seed0360-wizard-world-tour (832 keys, many levels): peak RSS 729 MiB, peak heap 290 MiB.

Where the resident memory is at the end (vmmap, 776 MiB in all):

| Region | Resident |
|---|---|
| V8 heap and array buffers | 365 MiB |
| Rosetta (JIT cache, other) | 134 MiB |
| malloc zones | 180 MiB, of which 14 MiB allocated (the rest freed but kept) |
| binaries, libraries, other | the rest |

## What 250 history points hold

Heap freed when each part of every point but the current one is dropped (after forward play;
after the `^R` workload in brackets):

| Part | seed4500 | seed0360 |
|---|---|---|
| Observation screens (1,920 cell objects a point) | 26.0 MiB [25.9] | 26.0 MiB |
| Copy maps (3,870–3,990 entries a point) and the copies only they hold | 79.1 MiB [27.5] | 62.8 MiB |
| Statics lists | 3.8 MiB | 3.8 MiB |
| Lua heap copies (array buffers; 21–22 of the 251 points have their own) | 10.3 MiB | 16.7 MiB |

A Map of 4,150 object keys takes 224 KiB here (no pointer compression in Node), so the 250
maps alone are about 55 MiB; the same entries as one flat array take 83 KiB.

## Sessions one after another (the judge's worker reuses the process)

Six long sessions (seed4500, seed0360, seed0014, seed4500, seed0360, seed4500), historyLimit
250, each closed before the next: heap used after close and GC 179–207 MiB each time (no
growth from session to session); RSS after each 725, 745, 783, 819, 818, 833 MiB; peak RSS
880 MiB. A closed session's history stays reachable until the next launch (the engine's
callbacks hold the game), and is freed then.
