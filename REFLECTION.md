<!--
DRAFT (2026-12-09), assembled by the implementation agent from METHODS.md, method/decisions.md and
results/LOG.md for the owner to rewrite in their own words before the deadline. phase2/README.md warns
that a high AI-detection score could count against a Best Method entry, so the facts and numbers
below are the material, not the final text. Numbers marked TODO are filled in at the freeze.
-->

# Reflection: NetHack in JavaScript by transpiling the C

## What we built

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

## How we worked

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

## Verification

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

## Phase 2, part by part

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

## What we learned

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
- **Size is a cost.** The diff against our Phase 1 commit grew from 641,808 to TODO bytes. Most of it is
  regenerated code that changes whenever the transpiler's output does, so we kept the emitter stable and
  put explanations in comments, which cost nothing. Some churn comes from one C line: the work-in-progress
  build checks `rn2()`'s argument and may call `impossible()`, which can wait for a key, so every caller of
  the PRNG became `async`. That costs 169 KB of the diff.

## Numbers

TODO at the freeze: final judge parts and composite, delta bytes, readability, lines of transpiler, runtime
and hand-written host code, test counts.
