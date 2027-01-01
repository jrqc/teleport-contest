# Reflection

I learned about the contest around the 15th of November and wanted to give it a shot. The deadline was in two weeks. My first plan was a multi-agent port of the skeleton, because a transpiler seemed almost impossible for a codebase this size. But in my previous experience with agentic coding, a small mistake can snowball pretty fast if you are not able to address the problem quickly enough, and in this game a small low-level mistake changes everything that follows. After chatting with Claude and learning more about transpilers, a transpiled solution seemed more feasible, and I decided to go with a custom transpiler.

I used Claude to chat about the design decisions. I then gave Claude Code a brief, had it investigate the C code first and write the design document, and approved its decisions before it implemented anything. Along the way I needed to make some changes, and I worked between Claude Code and Claude.

Transpiling an entire codebase and then being able to maintain it in the transpiled language seemed to be a great idea. Through Phase 2, though, I learned that doing it agentically was the better option. By choosing a transpiled solution I was aware of the problems it would cause for maintainability in Phase 2, but I couldn't predict how big the impact would be. Phase 1 ended at 100/100. Phase 2 ended at 46.3, 9th of 10: correctness was 87.7, but maintainability was 52.8.

Overall it was a good opportunity for me to learn more about how to work with AI coding. Since last year's big breakthrough in agentic coding I keep coming back to one question, and every improvement only reinforces it. Are today's programming languages the right interface for software? Whatever the answer is, this project taught me that testing matters more in the AI era. The agent wrote all of the code, so tests were the only way I could trust it.

---

## Appendix: project record

The reflection above is my own writing. Everything below was assembled by Claude Code, the implementation agent, and I include it unedited for anyone who wants the details: the agent's own draft account of the project, followed by a fact sheet with the timeline, scores and decisions.

## Part 1. Draft text (assembled by the implementation agent, 2026-12-09 to 12-30)

### Reflection: NetHack in JavaScript by transpiling the C

### What we built

We did not port NetHack by hand. We wrote a transpiler that reads the C source through clang and writes
one JavaScript module per C file, with the same function names in the same order. Structs became plain
objects wherever the C allows it. The few places where the C treats memory as bytes (punning unions, the
text stored after an engraving record, the Lua interpreter) run on a C-exact byte heap behind accessors.
The same transpiler also translated Lua 5.4.8 and Apple's POSIX regex library, so nothing in the game
logic is a rewrite.

Phase 1 took about 38 hours from the first commit to 100/100 on the judge (all 44 public and 56 held-out
sessions, every screen and every PRNG call). Phase 2 asked for four things on a newer NetHack: the same
screen parity, an undo/redo history, an extension host that runs JavaScript modules (Quendor), and
Livesnap, a portable save format to export and import mid-game.

### How we worked

One person directed two AI assistants: a planning assistant in chat that reviewed every report and design,
and Claude Code, which did the investigation, the transpiler, the runtime, the tests and the fixes. They
never talked to each other; every report and every decision passed through the owner. A standing brief
(`CLAUDE.md`) held the rules, and every lasting decision went into `method/decisions.md` with its date and
reason (44 by December 9).

The rules that mattered most:

- Never hand-edit generated JavaScript. A wrong output is fixed in the transpiler, the runtime or a C
  patch, and everything is regenerated.
- No special cases for tests, seeds or roles. A fix has to explain what the C does.
- Fix the earliest divergence first.
- When the documentation and the C disagree on behavior, the C is right; say so.

### Verification

The contest's C recorder was rebuilt locally until it re-recorded the public sessions byte for byte. From
then on it was a test generator, not an answer key: any input could be recorded in C and compared with the
port. Random differential testing (random options, play, meta keys, deep dives, bones, save chains,
special levels) found the last Phase 1 bugs, and the held-out failures went from 4 to 1 to 0 without our
ever seeing a held-out session.

In Phase 2 there is no C reference for undo or for Livesnap, so the port is compared with itself:

- **Undo:** a fuzzer plays a game, undoes and redoes, and compares the whole engine state with a game that
  never took the undone moves (700 cases per run), plus an audit of 110 checks, one per rule of `UNDO.md`.
- **Livesnap:** a tool exports a game, imports the record into a fresh process, dumps both engines
  completely (every module's statics, every monster and object) and compares them path by path; then both
  play on and their screens and PRNG calls must match. Every path we decided not to compare is listed with
  the reason (state that the C writes before every read, or that a C restore resets too).

### Phase 2, part by part

**Base.** Re-running the transpiler on the new C was most of the work. It was 1,197 upstream commits plus
45 fixes, and the regenerated engine differs from Phase 1's in 22,175 added and 15,341 deleted lines over 270 files.
The judge's Base score has been 24.47 to 24.78 of 25 (112 of 125 cases at the end) since the first run. We never learned
what the 13 failing cases were: the scored sessions are private, and every case of our differential batch against the
Phase 2 C recorder passes (150 of 150 on December 11).

**Undo.** Our first design used NetHack's own save and restore for the game and a JavaScript walk for
the rest. The fuzzer broke it three ways, all where the two met. These were fields the restore writes outside the save,
display caches against restored map memory, and a PRNG call logged by the restore. We replaced both
with a single walk that captures every module's state and writes it back in place (D35), and every case
passed. Undo went from 30 to 52 of 64 cases on the judge (December 10) and 53 by December 11. Its 10
performance points behave as workloads of 1.25 points, timed in steps but lost whole when memory runs over
its allowance: making the copier twice as fast changed nothing (December 11), while keeping each history
point's screen as a string and a typed array instead of 1,920 cell objects earned one workload, exactly
1.25 points (December 12). On December 30 the points' copies went from a Map to two arrays, which takes
the history's heap at 250 points from 158 to 121 MiB.

**Extensions.** The host loads modules from `data:` URLs and calls them from about 25 hooks that C
patches add to NetHack. Each hook was added at the end of an existing line, so no line of the generated
code moves. On the judge, Extension went from 0 to 36 of 62 cases (21.97 of 25 points). The failing cases go wrong
early (each costs about 0.12 points), and none of the start-up variants we tried locally shows a fault: both kit
modules in either order, each on or off, every form of the `mods` option, the selector, 13 role and race
combinations, and the branch's stairs. With no C build of the extension host there is no reference to compare
with, so those checks are against `API.md`'s text.

**Livesnap.** We treated an import as a restore with the record in place of the save file (D42): `main()`
asks the host where it would open a save, and the import fills the engine in the order `dorecover()`
would. The export reads every kept level from its level file, inside an undo capture, so exporting changes
nothing (D43). A part we could not write or read yet was refused with an error rather than dropped. A dropped part
would make a game that continues wrongly with no sign, while a refusal fails only that case. By December 9 the
refusals left were the ones the format cannot express, such as two timers with the same id after a bones level
(C does not renumber them, and FIELDS names a timer by its C id).

Comparing the port with itself has a blind spot: a field that both the export and the import leave out
round-trips perfectly. On December 11 a checker that validates each export as the judge does (the schema,
entity references and the plain authority rules), run over 600 records from fuzz games, found one. A
monster between levels was written without its destination and arrival fields, and a migrating object was
refused. Our two kit records hold neither. Both now follow FIELDS.md, and the checker is one of our gates.
The kit's records are thin evidence in general: they hold no trap, engraving, timer, light source, gas cloud
or long worm, so our writers for 573 of the field paths our fuzz exports produce never met a reference
record. Those we checked line by line against FIELDS.md and the C instead.

The specification was written from the C, but twice the C did something it says cannot happen. FIELDS
says a monster-alignment cache from an earlier move is never read. Leaving the tutorial sets the clock back
to the move the tutorial began, so the C reads exactly that cache (D45). FIELDS also has no field for
temporary status highlights, so after an import they are off, as after a C restore (D46). We wrote these down
as decisions and kept to the specification wherever its own comparison rules allowed.

### What we learned

- **Our own fuzzer shared our blind spots.** Every fuzz recipe wrote a player name into its options. Nine
  of the 44 public sessions do not: the player types the name. Every import of such a record stopped at
  "Who are you?". We found it only when we ran the same round trip over the public sessions (December 9).
  Test inputs need to come from somewhere other than the code's own assumptions.
- **A safety net stricter than C costs points.** In Phase 1, runtime traps on legal C (a pointer one past a
  single object, a stale pointer compared after a restore) ended sessions the C program continues. We
  audited every trap against the language, not against the tests.
- **The environment is part of the specification.** The recorder leaked its machine into the recordings: a
  daylight-saving flag from the real clock, the organizer's home path, `/dev/urandom` versus `/dev/random`
  in the options text. We reproduced the recorder byte for byte before porting anything.
- **Generated code is judged by people too.** Our first measured Diff Readability was 30.25 of 100, the
  lowest of the teams measured. A transpiler's output is correct by construction but not readable by
  default. Later measurements were 37.125 (December 12), 31.375 (December 18, with no commit of ours in
  between, so the judge's reader varies by several points) and 35.125 (December 27). On December 29 we
  moved our host from `js/phase2/` to `js/adapter/`, so that it comes first in the path-ordered diff
  instead of after 63,000 lines of regenerated engine (D49).
- **The browser is a second judge.** The hosted Play page runs the adapter in a browser. One import of
  `isDeepStrictEqual` from `node:util` stopped the whole page there while every Node check passed
  (December 10). Two gates now cover it: every import under the sources must be relative or `data:`, and
  the kit's example must play in headless Chrome exactly as in Node.
- **A readability fix can cost speed, and only a timing gate shows it.** Replacing the undo copier's
  generated per-class functions with plain closures (December 5) made captures and restores twice as slow
  (2.3 to 5.4 ms). Every correctness gate passed, and we found it five days later by timing each
  commit (`tools/undo/timing.mjs --root`). The fix kept the code readable: the transpiler writes plain
  functions that name each field, for the ten record classes whose arrays hold 86% of a capture (2.6 ms
  now). What V8 cannot make fast is one loop reading many kinds of objects; one function per kind it can.
  The same lesson came twice: comparing every typed array in one loop instead of as bytes made captures
  slower, not faster.
- **A reader sees names, not comments.** The readability judge strips comments, so we tested what is
  left: two fresh agents, each with 25 reads of the comment-stripped diff and 20 questions on how undo,
  Livesnap and the extension host work (December 12). Both answered all 20 from names and structure
  alone. What cost them reads was finding our code: in path order it starts at line 61,296 of 67,790,
  after the regenerated engine. That probe was too easy to tell anything apart. With 4 reads of 150 lines
  and questions on specifics (which function decides, exact conditions, edge cases), and a right guess
  counted at half, it scores 34% on the revision the judge measured at 35%, and 49% once our code comes
  first (`tools/readability/`). Every wrong answer was code the reader never reached; none was a misread.
- **Size is a cost.** The diff against our Phase 1 commit grew from 641,808 to 1,068,090 bytes. Most of it is
  regenerated code that changes whenever the transpiler's output does, so we kept the emitter stable and
  put explanations in comments, which cost nothing. Some churn comes from one C line: the work-in-progress
  build checks `rn2()`'s argument and may call `impossible()`, which can wait for a key, so every caller of
  the PRNG became `async`. That costs 169 KB of the diff.

### Numbers

See Part 2, "Final numbers".

---

## Part 2. Fact sheet

### Timeline

| Date (UTC) | Event |
|---|---|
| 2026-05-06 | Contest announced and opened (David Bau) |
| 2026-11-18 04:35 | Our first commit: Stage 1, a reference recorder that re-records all 44 public sessions byte for byte, then the clang front end and inventory |
| 2026-11-18 | Stage 1 design approved (D1–D7); transpiler, runtime and glue built; first push 18:53 |
| 2026-11-19 00:50 | First judged run of the transpiled build: 44/44 public, 52/56 held-out sessions |
| 2026-11-19 18:34 | 100/100 sessions (24,531/24,531 points), about 38 hours after the first commit |
| 2026-11-22 to 11-24 | Readability passes P1–P5 and (a)–(d) on the generated code, every session still passing |
| 2026-11-24 04:47 | `8e69e35`, our last Phase 1 push: the Phase 2 baseline (`phase2/FINALISTS.md`) |
| 2026-11-29 | Phase 1 freeze; qualified for Phase 2, which opened at 02:00 |
| 2026-11-30 | Phase 2 Stage 0: upstream kit merged, stub adapter, recorder built, sandbox checked |
| 2026-12-02 | Stage 1 (regenerate from the new C) and the Phase 2 design (D27–D33); M0 Base adapter pushed 20:26 |
| 2026-12-03 | First Phase 2 judge run (composite 15.93); undo redesigned as one walk (D35) |
| 2026-12-04 | M1 undo and redo pushed (Undo 0 → 30/64 cases) |
| 2026-12-05 | M2 extension host and Quendor (Extension 0 → 18 → 32/62); readability first measured, 30.25 |
| 2026-12-08 | M3 Livesnap import (D42): first Livesnap points (21/161) |
| 2026-12-09 | Livesnap export (D43), Quendor saves, refusals lifted; next run 129/161 |
| 2026-12-10 | The hosted Play page broke on a `node:util` import; browser gates added |
| 2026-12-11 | D47 (PRNG argument checks kept), D48 (undo column functions: captures 2× faster, no points) |
| 2026-12-12 | Packed history screens (one Undo workload, +1.25); readability 37.125 |
| 2026-12-13, 12-18, 12-27 | Kits private.40 and .41; readability 31.375 then 35.125 with no change of ours |
| 2026-12-29 | Owner's list of 12-29; host moved from `js/phase2/` to `js/adapter/` (D49) |
| 2026-12-30 12:52 | `5c48afc` pushed: rename, Livesnap import fix, undo option (b) |
| 2026-12-31 18:00 | Last push allowed (owner); deadline 2027-01-01 00:00 |

### Judge scores, by commit

Phase 1 (one point per matching screen; 44 public and 56 held-out sessions):

| Scored | Commit | Public | Held-out | Rank (transpiled) |
|---|---|---|---|---|
| 2026-11-19 00:50 | `9e66cf2` | 44/44 | 52/56 (91.49% screens) | 4 of 7 |
| 2026-11-19 06:40 | `5a185bd` | 44/44 | 55/56 (94.67%) | 4 of 6 |
| 2026-11-19 18:34 | `f63c072` | 44/44 | 56/56 (100%) | 1 (tied with 2) of 6 |
| 2026-11-22 18:29 | `8a5bfb6` | 44/44 | 56/56 | 1 (tied with 2) of 6 |
| 2026-11-23 12:35 | `a17eef9` | 44/44 | 56/56 | 1 (tied with 2) of 6 |
| 2026-11-23 18:34 | `e321f99` | 44/44 | 56/56 | 1 (tied with 2) of 6 |

Phase 2 (each part out of 25, passing cases in parentheses; composite = correctness × (delta + readability) / 100):

| Scored | Commit | Base | Livesnap | Undo | Extension | Delta | Readability | Composite | Rank |
|---|---|---|---|---|---|---|---|---|---|
| 12-03 02:10 | `07e7a4c` | 24.47 (102/116) | 0 (0/161) | 0.04 (0/64) | 0 (0/60) | 39.97 | 25 provisional | 15.93 | 9 of 9 |
| 12-04 14:26 | `4a49961` | 24.47 | 0 | 4.85 (30/64) | 0 | 39.44 | 25 provisional | 18.90 | 9 of 9 |
| 12-04 20:46 | `4a49961` | 24.47 | 0 | 4.22 (29/64) | 0 | 39.44 | 25 provisional | 18.49 | 9 of 9 |
| 12-05 06:38 | `c79cc2d` | 24.47 | 0 | 13.44 (44/64) | 17.17 (18/62) | 37.43 | 15.13 (30.25, on `c79cc2d`) | 28.95 | 9 of 9 |
| 12-05 15:54 | `c79cc2d` | 24.51 (111/125) | 0 | 13.52 | 17.17 | 37.43 | 15.13 | 29.01 | 9 of 9 |
| 12-05 19:30 | `b3e6932` | 24.51 | 0 | 17.21 (51/64) | 21.03 (32/62) | 36.97 | 15.13 | 32.69 | 9 of 9 |
| 12-06 01:44 | `e834e38` | – | – | – | – | 36.92 | 15.13 | 32.77 | 9 of 9 |
| 12-08 14:01 | `a0f8e6d` | 24.66 (112/125) | 2.74 (21/161) | 19.76 (52/64) | 21.03 | 35.65 | 15.13 | 34.63 | 9 of 9 |
| 12-09 20:57 | `ea27ea7` | – | – | – | – | 35.30 | 15.13 | 42.19 | 7 of 9 |
| 12-10 03:31 | `c24e385` | 24.78 (112/125) | 18.63 (129/161) | 19.72 (52/64) | 21.97 (36/62) | 35.19 | 15.13 | 42.82 | 7 of 9 |
| 12-10 15:25 | `a1cf115` | 24.78 | 18.63 | 19.81 (53/64) | 21.97 | 35.32 | 15.13 | 42.97 | 8 of 9 |
| 12-11 15:04 | `b31cdca` | 24.78 | 18.63 | 19.81 | 21.97 | 35.20 | 15.13 | 42.87 | 8 of 9 |
| 12-12 14:43 | `38f860b` | – | – | – | – | 35.19 | 18.56 (37.125) | 46.46 | 7 of 9 |
| 12-13 05:23 | `38f860b` | 24.78 | 18.63 | 20.64 (53/64) | 21.97 | 35.19 | 18.56 | 46.24 | 7 of 9 |
| 12-18 20:10 | `38f860b` | 24.78 | 18.63 | 20.64 | 21.97 | 35.19 | 15.69 (31.375) | 43.77 | 7, then 8 of 9 |
| 12-27 15:25 | `38f860b` | 24.78 | 18.63 | 20.64 | 21.97 | 35.19 | 17.56 (35.125, on `38f860b`) | 45.38 | 8, then 9 of 10 |
| 12-30 19:12 | `5c48afc` (final) | 24.78 (112/125) | 18.63 (129/161) | 22.31 (55/64) | 21.97 (36/62) | 35.19 | 17.56 (stale: `38f860b`'s measurement) | 46.26 | 9 of 10 |

"–": that run's parts were not kept (`history.json` gives only the composite). Readability is the
judge's score out of 100 (in parentheses) halved; a team that pushes after a measurement keeps its
last measured score.

### Decisions D1–D51 (method/decisions.md)

| | Date | Decision |
|---|---|---|
| D1 | 11-18 | Unions whose members are punned stay byte-level; the rest become objects (4 flagged) |
| D2 | 11-18 | Lua 5.4.8 is transpiled by the same transpiler (byte heap), not replaced by a JS Lua |
| D3 | 11-18 | Annotations live in `transpiler/annotations.jsonc`, outside the judged `js/` |
| D4 | 11-18 | `struct engr` is an object with a trailing byte area for its text |
| D5 | 11-18 | The template skeleton is deleted in one commit once the transpiled build runs |
| D6 | 11-18 | Upstream reports are drafted by the agent and posted by the owner |
| D7 | 11-18 | First push only once the game boots in JavaScript |
| D8 | 11-18 | A reference recorder environment replaces the shipped recorder build (44/44 byte-identical) |
| D9 | 11-18 | Three hand-written overrides, each pinned to a hash of its C: qsort, `nhl_alloc`, `docompress_file` |
| D10 | 11-18 | Score files are created when missing, never truncated on a missing `prevGame` (API.md was wrong) |
| D11 | 11-18 | Browser play goes through a hand-written entry over the same transpiled game |
| D12 | 11-19 | Judge results table in CLAUDE.md, checked every session until the Phase 1 freeze |
| D13 | 11-19 | F1: capture buffer at upstream HEAD's size on top of the older patch 006 |
| D14 | 11-19 | F5: the older patch 006's raw-mode behavior is kept |
| D15 | 11-19 | F2: Apple's regex source (Libc-1752.120.2) is vendored and transpiled |
| D16 | 11-19 | F19: the organizer's unknown Libc version is accepted as a low risk |
| D17 | 11-19 | Testing order: sandbox, then option fuzzing and random play, then bones, saves, deep and special levels |
| D18 | 11-19 | Our recordings use the organizer's `HOME` path |
| D19 | 11-19 | F20: blank screens are left out, as the runner leaves them out on the C side |
| D20 | 11-19 | Pointer rules: one past a lone record is valid; a pointer read from a save equals no live object |
| D21 | 11-19 | Trap audit: every runtime trap classified, traps on legal C replaced, a checker for new ones |
| D22 | 11-19 | One block used as two types stays a detector (open; no case appeared) |
| D23 | 11-19 | Rotating-seed fuzz batches with a list of the levels each run reached |
| D24 | 11-19 | Readability plan P1–P4 before the Phase 1 freeze |
| D25 | 11-19 | Stop changing code after the 100/100 result |
| D26 | 11-19 | Method documents live in `method/` |
| D27 | 12-02 | Phase 2 design and order: Base adapter, Undo, Extension host and Quendor, Livesnap; push at milestones |
| D28 | 12-02 | The adapter reads the kit's `phase2/state/nethack-5.0.0.json` at run time |
| D29 | 12-02 | C changes are a patch series read through a clang overlay; the recorder stays untouched |
| D30 | 12-02 | Undo restores exactly; correctness first, speed after the undo fuzzer passes |
| D31 | 12-02 | Readability (e) reverted on `phase2` (+21,988 bytes of unjudged churn) |
| D32 | 12-02 | An omitted `unix_username` means no account at all |
| D33 | 12-02 | Livesnap import prototyped early on the kit's two records |
| D34 | 12-02 | Observation screens are encoded as the kit's recorder encodes them, then decoded as a terminal shows them |
| D35 | 12-03 | Undo captures the whole module state in one walk and writes it back in place; no NetHack save or restore at undo |
| D36 | 12-03 | After a prefix key (`F`, `m`, `g`, `G`) the phase is `'prompt'` |
| D37 | 12-04 | Our recorder shows what the judge's Linux-built recorder shows (`/dev/urandom`) |
| D38 | 12-05 | A module book or scroll no listener reads gets `strange_feeling()`; an uninvoked invokable, "Nothing happens." |
| D39 | 12-05 | Module artifacts have room for 32; `createObject` with the wrong artifact type throws |
| D40 | 12-05 | `door_message` is asked in `vpline()`, before NetHack's length, MSGTYPE and repeat checks |
| D41 | 12-05 | A NetHack save keeps the game's extension modules and their state |
| D42 | 12-08 | Livesnap import is a restore with the record in place of the save file |
| D43 | 12-09 | Livesnap export reads the other levels from their level files inside an undo capture |
| D44 | 12-09 | Text that is not valid UTF-8 is written with U+FFFD |
| D45 | 12-09 | The tutorial's suspended game is written and read; `align_shift()`'s cache is kept |
| D46 | 12-09 | Display options changed in play are applied on import by the O command's own steps |
| D47 | 12-11 | `rn2`, `rnl`, `rnd` and `d` keep their argument checks (compiling them out would save 168,967 bytes) |
| D48 | 12-11 | Undo captures read the hottest record classes through generated column functions |
| D49 | 12-29 | The Phase 2 host lives in `js/adapter/` (was `js/phase2/`), so it comes first in the diff |
| D50 | 12-30 | Undo option (b): a history point keeps two arrays of copies, not a Map |
| D51 | 12-30 | `5c48afc` is the final code unless a judge component falls; then only the cause is reverted. No push after Dec 31 18:00 |

### What failed and why

Phase 1:
- **Capture buffer (F1).** The port used the older patch 006's 6,144-byte screen buffer; Gehennom screens in
  held-out sessions overflowed it and trapped. Fixed 11-19 (D13).
- **Regex (F2).** `regcomp`/`regexec` were missing, so a config with a regex option trapped at startup.
  Fixed by transpiling Apple's own regex (D15).
- **Blank screens (F20).** The runner drops blank screens on the C side only, so every later screen was one
  step off. Fixed 11-19 (D19).
- **Traps stricter than C.** A pointer one past a lone record and a stale pointer from a save file trapped
  where C continues (D20, D21).
- **API.md was wrong about `prevGame`.** Truncating the score file on a missing `prevGame` broke seed0030
  (D10).
- **The recorder's environment leaked into the recordings:** a daylight-saving flag from the real clock,
  the organizer's home path, and in Phase 2 `/dev/urandom` against `/dev/random` (D8, D18, D37).

Phase 2:
- **First undo design.** NetHack's save and restore for the game plus a JavaScript walk for the rest broke
  three ways where the two met: fields the restore writes outside the save, display caches against
  restored map memory, and a PRNG call logged by the restore. Replaced by one walk (D35).
- **Prefix keys.** The phase after `F` was `'command'`, which made it an undo and export point (D36).
- **Player name.** Every fuzz recipe set a name, but 9 of the 44 public sessions type it, so every import of
  such a record stopped at "Who are you?" (found 12-09).
- **Browser.** One `node:util` import stopped the hosted Play page while every Node check passed (12-10).
- **Speed.** Replacing the undo copier's generated functions with closures made captures twice as slow; no
  correctness gate showed it, a timing comparison found it five days later (D48).
- **Livesnap blind spot.** A monster between levels was written without its destination fields, and a
  migrating object was refused; our two kit records hold neither, and a round trip of our own export
  cannot see a field both sides leave out. Found by validating fuzz exports as the judge does (12-11).
- **Readability.** First measured 30.25, the lowest; our code came after 58,000 to 63,000 lines of
  regenerated engine in the path-ordered diff (D49 on 12-29).
- **Undo performance.** Three or four of the eight performance workloads earned nothing; the 2× speed-up
  changed no workload, the packed screens earned one (memory), option (b) on 12-30.
- **Import without a presentation part** (optional in FIELDS.md) used option defaults instead of the
  nethackrc's: fixed 12-30.
- **Never identified:** 13 of 125 Base cases, 26 of 62 Extension cases (they go wrong early) and 32 of
  161 Livesnap cases. The scored sessions are private, and our local checks of each pass.
- **Process.** The Mac slept during the gates of 12-29, so one gate run took a day.

### Final numbers

From the judge's run of 2026-12-30 19:12 on `5c48afc`, the final code (kit 2.0.0-private.41):

| | |
|---|---|
| Correctness | 87.69 of 100: Base 24.78 (112/125 cases), Livesnap 18.63 (129/161), Undo 22.31 (55/64), Extension 21.97 (36/62); 25,665 matched screens |
| Delta | 1,068,090 weighted bytes, 35.19 of 50 (481 files changed against `8e69e35`: 32,264 lines added, 15,782 deleted) |
| Readability | 35.125 of 100 (562 of 1,600 answers), 17.56 of 50, measured 2026-12-27 on `38f860b`; `5c48afc` not measured |
| Composite | 46.26; rank 9 of 10 (others 41.21–83.13) |
| Phase 1 | 100/100 sessions, 24,531/24,531 points, from 2026-11-19 18:34; baseline `8e69e35` |

Code (lines, at `5c48afc`):

| Part | Lines | Files |
|---|---|---|
| Transpiler (`transpiler/`, JavaScript, without `out/` and vendored sources) | 8,110 | 33 |
| C patches for Phase 2 hooks and commands (`transpiler/c-patches/`) | 3,985 | 31 |
| Hand-written C runtime (`js/crt/`) | 4,949 | 26 |
| Hand-written overrides (`js/hand/`) | 120 | 2 |
| Hand-written Phase 2 host: adapter, undo, Livesnap, extension host (`js/adapter/`) | 8,683 | 61 |
| Generated engine (`js/nh/`, NetHack, Lua and regex) | 344,696 | 293 |
| Tools and tests | 9,762 | – |

Tests and gates (each push): 44/44 public sessions screen for screen in the judge's sandbox
(11,405 screens); undo fuzz 700 cases (685 pass, 0 fail, 15 skipped); UNDO.md audit 110 checks;
93 unit tests; the kit's example; Livesnap export and import checks; schema check of 164 exports;
extension crash fuzz 20 cases; browser imports (545 files) and the example in headless Chrome.
Decisions: 51 (`method/decisions.md`).
