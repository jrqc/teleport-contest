// js/adapter/livesnap/levelmoves.js: the move each level file was written at. savelev() writes it
// in the file (the move the level was left, kept while levels are copied), and c-patch 028 reports
// it here, so the export loads a kept level with the clock at that move (FIELDS.md 9.7) without
// reading its file twice. Registered with the engine's statics: undo rolls the level files and
// these moves back together.
import { statics as undoable } from '../../crt/statics.js';

/** By ledger number: the timestamp in that level's file. */
export const levelMoves = [];
undoable('livesnap/levelmoves', () => ({ levelMoves }));

/** savelev() wrote level `ledger`'s file at `move`. */
export function levelSaved(ledger, move) { levelMoves[ledger] = move; }

/** A game's end: no level file is left. */
export function resetLevelMoves() { levelMoves.length = 0; }

/**
 * Whether the export is reading kept levels from their files (export.js keptLevelParts()): c-patch 031
 * then has restore_waterlevel() leave a Plane's bubbles as filed. Set only within one export.
 */
export let readingKeptLevels = false;
export function setReadingKeptLevels(reading) { readingKeptLevels = reading; }
