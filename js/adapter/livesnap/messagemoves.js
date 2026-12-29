// js/adapter/livesnap/messagemoves.js: the move each message line began at (phase2/state/
// FIELDS.md 12.2, MessageEntry.move). tty keeps the lines, the top line (gt.toplines) and the
// message window's ring of remembered lines (wins[WIN_MESSAGE].data), but not their moves, so
// c-patch 027 reports them: update_topl() begins the top line at the current move; a prompt's
// answer and a line put into the history (putmsghistory()) begin it at none (-1); a message joined
// onto the top line keeps its move; remember_topl() gives the ring slot it fills the top line's
// move. The moves are registered with the engine's statics, so undo rolls them back.
import { statics as undoable } from '../../crt/statics.js';

/** The top line's move and each ring slot's, by slot index (null: none). */
export const lineMoves = { top: null, slots: [] };
undoable('livesnap/messagemoves', () => ({ lineMoves }));

/** The top line begins at `move` (-1: none). */
export function lineBegun(move) { lineMoves.top = move < 0 ? null : move; }

/** Ring slot `slot` keeps the top line, with its move. */
export function lineRemembered(slot) { lineMoves.slots[slot] = lineMoves.top; }

/** A game's end: no line has a move. */
export function resetLineMoves() { lineMoves.top = null; lineMoves.slots.length = 0; }
