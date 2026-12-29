// js/adapter/livesnap/fields/history.js: the HistoryState facts (phase2/state/FIELDS.md 12.2) kept
// beside the message ring, the game log and the wishes: the C globals and function statics the
// ruleset reads to word, suppress or time a later message (two of them also decide a random draw).
// A traditional save file omits them all; a continuous reader keeps them. The engine object is
// engineGlobals (decl.js's namespace).
import { bool, custom, historicalId, key } from './convert.js';
import { moduleStatic } from './engine.js';
import { wins } from '../../../nh/wintty.js';

/** allmain.c mvl_change: the delayed shape change rolled while Unchanging or helpless. */
const SHAPE_CHANGES = ['none', 'polymorph', 'lycanthropy'];

/**
 * tty's ^P recall cursor (topl.c tty_doprev_message()): the message window's maxcol, counted back
 * from maxrow, the slot the next message is written to; 0 when they are equal (the live message).
 */
const messageRecallOffset = custom(
    (globals) => { const cw = wins[globals.$G.WIN_MESSAGE]; return (cw.maxrow - cw.maxcol + cw.rows) % cw.rows; },
    (globals, offset) => { const cw = wins[globals.$G.WIN_MESSAGE]; cw.maxcol = (cw.maxrow - offset + cw.rows) % cw.rows; });

/** A long function static, a move, as int64. */
const moveStatic = (module, name) => moduleStatic(module, name, String, Number);

/** A game log entry's attributes (GameLogEntry.attributes): the LL_* bits of global.h, lowest bit first. */
export const GAME_LOG_ATTRIBUTES = ['wish', 'achievement', 'unique monster', 'divine gift', 'life saving', 'conduct', 'artifact',
    'genocide', 'killed pet', 'alignment', 'ascension dump', 'game dump', 'minor achievement', 'spoiler', 'dump only', 'debug'];

export const HISTORY_FACTS = {
    messageRecallOffset,
    lastHidingMonster: historicalId('monster', 'gl.last_hider'),   // mon.c hideunder(), read by mhitm.c mattackm()
    whatDoesIntroShown: moduleStatic('pager', 'dowhatdoes$once', Boolean, Number),
    simpleOptionsHelpEnabled: bool('gs.simple_options_help'),
    warningArtifactVisibleMonsterCount: 'gw.warn_obj_cnt',
    autoSelectHintWithoutConfirmationCount: 'ga.A_first_hint',   // pickup.c query_category()
    autoSelectHintWithConfirmationCount: 'ga.A_second_hint',
    returningWeaponMessageCooldownMove: moveStatic('mthrowu', 'return_from_mtoss$do_not_annoy'),
    elementalSiegeMessageCooldownMove: moveStatic('mon', 'elemental_clog$msgmv'),
    // uhitm.c hitum_cleave(): the next sweep goes clockwise when its static is TRUE (FALSE at start)
    nextCleaverSweepDirection: moduleStatic('uhitm', 'hitum_cleave$clockwise',
        (clockwise) => (clockwise ? 'clockwise' : 'counterclockwise'), (wire) => Number(wire === 'clockwise')),
    pendingDelayedShapeChange: moduleStatic('allmain', 'mvl_change', (n) => SHAPE_CHANGES[n], (wire) => SHAPE_CHANGES.indexOf(wire)),
    lastCannibalismCheckMove: moveStatic('eat', 'maybe_cannibal$ate_brains'),
    lastMentionedDecor: key('terrain', 'iflags.prev_decor'),   // pickup.c describe_decor()
};
