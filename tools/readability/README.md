# Readability probe

A local stand-in for the Diff Readability judge (phase2/README.md), which strips comments and asks a
reader questions about our Livesnap, Undo and Extension changes (200 questions, 4 attempts each). We
do not know the judge's reader, its questions or how much of the diff it reads; this probe was
calibrated against one measured point: 35.125% (562/1600) on `38f860b`, 2026-12-27.

1. `node tools/readability/mkdiff.mjs REV > change.diff` builds the comment-stripped diff.
2. A fresh agent gets `change.diff` and `questions.md` (40 questions on specifics: exact
   conditions, order of steps, edge cases, which function decides), a reading budget of
   **4 reads of at most 150 lines**, no other tool or file, and the instruction to ignore any
   project notes in its context. It answers each question, or writes "not found" and a guess.
3. Grade against `key.md` (checked against the code). Count an answer found in the diff as 1, a
   right guess as 1/2 (the questions give some answers away, and our agents carry this
   repository's notes; the judge's reader has neither).

Results, 2026-12-30 (one reader per revision):

| Revision | Our code in the diff | Found in the diff | Right guesses | Score (guess = 1/2) |
|---|---|---|---|---|
| `38f860b` (judge: 35.1%) | lines 63,641-71,018 of 71,112 | 1.5 | 24 | 13.5/40 = 34% |
| `4c424d5` (js/phase2 moved to js/adapter, D49) | lines 1-7,378 of 71,112 | 10 | 19 | 19.5/40 = 49% |

With 10 reads of 200 lines, both readers scored 85-94%: too generous to tell revisions apart.
Every wrong answer in either round was code the reader did not reach within its budget; no answer
it read was misread.
