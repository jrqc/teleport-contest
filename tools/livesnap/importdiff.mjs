#!/usr/bin/env node
// tools/livesnap/importdiff.mjs: the import's state oracle. Plays a game to a command boundary,
// dumps the whole engine state (every module's statics, $G, the monsters and objects by id),
// exports the game (js/adapter/livesnap/export.js exportRecord), imports that record into a fresh
// game and dumps again: every path that differs is state the record or the import misses. Then
// both games play on with the same keys, and their screens and PRNG calls are compared.
//   node tools/livesnap/importdiff.mjs                          the kit example's game 1 (boundary 6)
//   node tools/livesnap/importdiff.mjs KIND SEED KEYS [--then N] a fuzz recipe's first segment after KEYS keys
//   node tools/livesnap/importdiff.mjs RECIPE.json - KEYS ...   a recipe of its own ({segments: [{seed, datetime, nethackrc, moves, jsModules?}]})
//   --segment N (that segment instead, after playing the ones before it with the same storage: a
//   restored game, a bones level)   --show N (differing paths to print, 60)   --all (no default filters)
//   --record FILE (write the exported record there)
import { differences, example, dumpState, stateDifferences, withModuleFiles } from './lib.mjs';
import { gen } from '../fuzz/gen.mjs';
import { InMemoryStorage } from '../../js/storage.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { NHCORE } from '../../js/nh/hack.h.js';
import { M_AP } from '../../js/nh/monst.h.js';
import { S } from '../../js/nh/defsym.h.js';
import { CORPSE, EGG, FIGURINE, SLIME_MOLD, STATUE, TIN } from '../../js/nh/objects.h.js';
import { NON_PM } from '../../js/nh/permonst.h.js';

const args = process.argv.slice(2);
const flag = (name, fallback) => (args.includes(name) ? Number(args[args.indexOf(name) + 1]) : fallback);
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--') && args[i - 1] !== '--all'));
const recordFile = args.includes('--record') ? args[args.indexOf('--record') + 1] : null;
const show = flag('--show', 60);
const then = flag('--then', 40);
const rngContext = flag('--rng-context', 0);

// a recipe segment's launch: its modules as session.json names them ({id, entry, source}) or with their files
const launch = (segment) => withModuleFiles({ seed: segment.seed, datetime: segment.datetime, tzOffset: segment.tzOffset ?? 0, nethackrc: segment.nethackrc,
    configfile_path: segment.configfile_path, ...(segment.jsModules ? { jsModules: segment.jsModules } : {}) });
const segmentKeys = (segment) => [...segment.moves.replace(/\r/g, '\n')];
let config, keys, stop, before = [];
if (positional.length >= 3) {
    const [kind, seed, count] = positional;
    const segments = kind.endsWith('.json') ? JSON.parse(readFileSync(kind, 'utf8')).segments : gen(kind, Number(seed)).segments;
    const n = flag('--segment', 1);
    if (!segments[n - 1]) throw new RangeError(`the recipe has ${segments.length} segments, not ${n}`);
    before = segments.slice(0, n - 1);
    config = launch(segments[n - 1]);
    keys = segmentKeys(segments[n - 1]);
    stop = Number(count);
} else {
    config = example.segments[0].config;
    keys = [...example.segments[0].keys, ...example.segments[1].keys];
    stop = example.segments[0].keys.length;
}

const adapter = await import('../../phase2-adapter.mjs');
const { exportRecord } = await import('../../js/adapter/livesnap/export.js');
const { freshStream } = await import('../../js/adapter/livesnap/state.js');
const { ledger_no } = await import('../../js/nh/dungeon.js');
const { u, svl } = await import('../../js/nh/decl.js');
const { LFILE_EXISTS } = await import('../../js/nh/dungeon.h.js');
const { Is_waterlevel } = await import('../../js/nh/dungeon.macros.js');

// the state, less what play never reads before writing it, or reads only in debugging text, and
// what a C load (restore.c) does not carry either; each checked in js/nh:
const SCRATCH = [
    /^hacklib\.visctrl/, /^hack\.in_rooms\$buf/, /^decl\.gc\.cvt_buf/, /^calendar\.yyyymmddhhmmss/,   // static result buffers
    /^rect\./, /^sp_lev\.SpLev_Map/, /^decl\.gr\.r\./, /^decl\.g[mntvx]\.(made_branch|m(in|ax)_r[xy]|n_loc_filled|tb[xy]|vault_[xy]|xstart)$/,   // level creation's
    /^decl\.gg\.g(typ|x|y)$/, /^\$G\.morc$/, /^wintty\.wins\.0\.cur[xy]$/, /^wintty\.wins\.2\.cur[xy]$/, /^decl\.gv\.vis$/,
    /^getline\.suppress_history$/, /^getpos\.defaultHiliteState$/, /^decl\.gp\.p_aligntyp$/, /^makemon\.align_shift\$oldmoves$/,
    /^botl\.cache_/, /^termcap\.tty_delay_output\$no_delay$/, /^decl\.gn\.now_or_before_idx$/,
    /^decl\.u\.t[xy]$/,   // Hero.travelTarget: read only while travelling (FIELDS.md), never at a command boundary
    /^decl\.gr\.role_(pa|post_attribs)$/,   // role.c's prompt builder resets them at each call
    /^wintty\.p2_extensions_selector\$under\./,   // the screen under the module selector, saved as it opens
    /^cmd\.lock_mouse_buttons/,   // getpos()'s copy of gc.Cmd.mousebtn, restored when it returns
    /^(objnam\.obufs|objnam\.obufidx|do_name\.nextmbuf|pager\.do_screen_description\$look_buf|wintty\.compress_str\$cbuf|invent\.xprname\$li|version\.rt_opts)/,   // rotating and static buffers
    /^decl\.g[ixy]\.(invbuf|invbufsiz|you_buf|you_buf_siz|xnamep)/,   // grown scratch buffers
    /^decl\.gs\.saved_pline/,   // the dumplog's last messages: written to the dumplog only, which a C load drops too
    /^invent\.loot_classify\$armcat$/, /^decl\.gc\.cached_pickinv_win$/, /^wintty\.wins\.([4-9]|\d\d)(\.|$)/,   // a table built at first use; windows kept for reuse
    /^decl\.g[ft]\.(false|true)_rumor_/,   // rumors.c's file offsets, found at the first rumor
    /^decl\.gh\.hitmsg_/,   // mhitu.c: "again" joins one monster's consecutive attacks within its turn
    /^eat\.newuhs\$save_hs$/, /^\$G\.nomux_anim_id$/,   // read only while a meal goes on; the capture's frame counter
    /^\$G\.ttyDisplay\.dismiss_more$/, /^wintty\.wins\.2\.data/,   // tty port state (its status window's text), which a C load resets too
    /^decl\.gm\.maploc$/, /^decl\.gp\.propellor$/, /^decl\.gd\.domove_succeeded$/, /^display\.tgfirst/,   // set before every read
    /^cmd\.extcmds_match\$retmatchlist$/, /^invent\.dfeature_at\$altbuf$/, /^do_wear\.(Narmorpieces|Naccessories|armoroff\$offdelaybuf)$/,
    /^pickup\.add_valid_menu_class\$vmc_count$/, /^decl\.gv\.valid_menu_classes$/, /^decl\.gc\.class_filter$/,   // reset as a menu is built
    /^decl\.gn\.nambuf$/, /^hacklib\.s_suffix\$buf$/, /^mkroom\.shrine_pos\$buf\./, /^insight\.piousness\$buf$/, /^attrib\.from_what\$buf$/, /^trap\.trapnote\$tnbuf$/,   // static result buffers
    /^polyself\.uasmon_generation$/,   // compared only within one call of polymon()
    /\.mextra\.eshk\.bill_p$/,   // null before the hero first enters; a C load points it at bill[0] (shk.c restshk())
    /^hacklib\.ing_suffix\$buf$/, /^cmd\.doc_extcmd_flagstr\$Abuf$/, /^pager\.waterbody_name\$pooltype$/, /^windows\.encglyph\$encbuf$/,   // static result buffers
    /^decl\.gp\.p_t(rouble|ype)$/,   // can_pray()'s; read only by that prayer's pleased(), after nomul(-3) and before any command boundary
    /^vision\.(vis_func|varg)(\.|@|$)/,   // view_from()'s callback, set as it starts (vision.c)
    /^decl\.gn\.new_locations(\.|@|$)/,   // mkmap.c's work array, freed when the map is made
    /^decl\.gg\.gbuf\.\d+\.\d+\.glyphinfo\.gm\.sym\.symidx$/,   // read from the glyph buffer by nothing (show_glyph() compares glyph, ttychar, color, flags, tile; tty prints ttychar): clear_glyph_buffer() leaves 0, show_glyph(GLYPH_UNEXPLORED) S_unexplored's
    /^decl\.go\.occtxt/, /^cmd\.timed_occ_fn$/, /^pray\.turn_undead_range$/,   // an occupation's, gone at a command boundary
    /^decl\.go\.objs_deleted$/,   // objects freed at the end of the move, which nothing reads before
    /^makemon\.align_shift\$lev/,   // the alignment cache's level (the record keeps it only for a move that can read it: command.js)
    /^makemon\.(mongen_order|mclass_maxf|mongen_order_init)$/,   // mkclass()'s order, built from mons[] at first use
    /^decl\.gs\.smeq$/, /^decl\.g[xy]\.[xy]size$/, /^sp_lev\.(splev_init_present|get_unpacked_coord)/, /^rnd\.rng_caller_/,   // level creation's; the PRNG log's caller
    /^decl\.go\.opt_(phase|initial|from_file)$/, /^options\.opt_set_in_config$/, /^decl\.gd\.done_seq$/,   // option-setting state (phase, parseoptions()'s flags, #saveoptions' marks), the fuzzer's death count: a C load has its boot's
    /^decl\.gs\.somebody_can_move$/, /^decl\.gl\.last_command_count$/,   // set before every read (movemon(), rhack())
    /^decl\.iflags\.getloc_travelmode$/, /^decl\.gd\.domove_attempting$/,   // in no record or save (an iflags, a prefix's move bits): a C load has 0
    /^decl\.iflags\.in_lua$/,   // read only while a config file is parsed (cfgfiles.c); a C load leaves the boot's Lua init's TRUE
    /^decl\.gl\.lua_(ver|copyright)$/, /^mail\.laststattime$/, /^decl\.gb\.bl_hilite_moves$/,   // filled at first use; status hilite timing (presentation, reset by a C load)
    /^decl\.gc\.cmd_(key|bind)/, /^mon\.itermon/, /^decl\.gb\.bones$/,   // set before every read
    /^cmd\.cmd_from_ecname\$cmdnamebuf$/,   // written before every return (cmd.c), read only up to its NUL
    /^botl\.(status_hilite2str|conditionbitmask2str)\$buf$/,   // result buffers, written before every return (botl.c; the export's hilite rules)
    /^decl\.gc\.chosen_symset_(start|end)$/, /^decl\.gs\.symset_count$/,   // the symbols file's parse state, reset as read_sym_file() starts (files.c)
    /^decl\.gc\.color_colorings(\.|@|$)/, /^decl\.gs\.save_(menucolors|colorings)(\.|@|$)/,   // the color picker's own colorings, built alike at its first use, and its save slots (coloratt.c basic_menu_colors())
    /^decl\.gm\.menu_colorings(\.next)*\.match\.re\.re_g$/,   // a compiled pattern's heap address, not its content
    /^botl\.splitsubfields\$subfields(\.|@|$)/,   // cleared as every call starts (botl.c)
    /^decl\.gb\.blstats/,   // the status's last values: the first bot() after a load redraws every field
    /^rnd\.(rng_logfile|rng_call_count)/, /^nhlua\.nhl_rnglog/, /^termcap\.nomux/,   // logs and output buffers
    /^decl\.gg\.glyph_reset_timestamp$/, /^decl\.svc\.context\.tribute\.tributesz$/,   // written, never read
    /\.mextra\.e[a-z]+\.parentmid$/,   // a clobber check's cookie, which a reader rebuilds from parentMonster (FIELDS.md section 6)
    /^decl\.gp\.petname_used$/, /^decl\.gl\.lua_sid$/, /^topl\.tty_getmsghistory\$nxtidx$/,   // reset by a C load too
    /^decl\.svl\.level_info\.0\.flags$/,   // the insurance file, written at the next level change
    /^questpgr\.questlua$|^decl\.gl\.luathemes/,   // Lua state addresses
    /^unixunix\.buf\./,   // unixunix.c's stat() result, filled before each read (the restore stats its save file)
    /^decl\.svo\.omoves$/,
    /^vision\.(start_row|start_col|step|cs_rows|cs_left|cs_right)(\.|$)/,   // view_from()'s working state, set as it starts
    /^decl\.gk\.kickedloc\./,   // the square a kick aimed at, avoided by pets while monsters move that turn; the next command that takes time resets it (cmd.c rhack(), hack.c domove()) or kicks again first   // a level file's timestamp: getlev() reads it before every use (the import: its other levels')
    /\.\$fromSave$/,   // the runtime's mark on a union cell read from a save file (js/crt/ucell.js: stale pointer bytes)
    /^decl\.gl\.lock$/,   // the level files' name prefix: getlock() takes the first free letter, twice after a rename while the character is chosen (unixmain.c, regularize() turning its '.' into '_'); a C restore takes its own
    /^decl\.iflags\.rename(allowed|inprogress)$/, /^decl\.gr\.rfilter\./,   // askname()'s and the role menu's: read only while the character is chosen (role.c, wintty.c)
    /^allmain\.mvl_wtcap$/, /^decl\.gp\.potion_(unkn|nothing)$/, /^eat\.start_eating\$msgbuf$/, /^decl\.ga\.abort_looting$/, /^decl\.gs\.sellobj_first$/,
    /^potion\.drink_ok_extra$/, /^decl\.gm\.mesg_given$/, /^zap\.flash_str\$fltxt$/, /^coloratt\.color_attr_to_str\$buf$/,   // set before every read (moveloop_core() after movemon(), peffects(), start_eating(), doloot_core(), use_container(), dodrink(), m_throw()); flash_str()'s and color_attr_to_str()'s result buffers
    /^decl\.go\.opt_(need_redraw|need_glyph_reset|reset_custom(colors|symbols)|update_basic_palette)$/,   // doset() clears them as it starts, before any read (options.c)
    /^wintty\.tty_status\./, /^windows\.status_vals\./, /^do\.dowipe\$buf$/,   // the status line's per-field caches, which a C load also starts empty (its first bot() sends every field); dowipe()'s occupation text
    /^decl\.gw\.wportal$/,   // the Plane's magic portal: movebubbles() finds it when null (set_wportal()), and nothing else reads it (mkmaze.c)
    /^selvar\.selection_flood_check_func$/, /^sp_lev\.floodfillchk_match_under_typ$/,   // set by every caller before its selection_floodfill() (cmd.c, getpos.c, sp_lev.c)
    /^decl\.gk\.known$/,   // set before every read (doread() clears it, each detection sets it: read.c, detect.c)
    /^getpos\.getpos_hilite_state$/, /^decl\.gw\.wsettings\.map_frame_color$/,   // getpos()'s highlight toggle and the frame color it sets, which no record keeps (FIELDS.md has neither) and which show only while getpos() asks
    /^decl\.ga\.animal_list(\.|@|$)/, /^decl\.ga\.animal_list_count$/, /^botl\.get_strength_str\$buf$/,   // pick_animal()'s table, built from mons[] at first use; a result buffer
    /^display\.swallowed\$last[xy]$/, /^do_name\.rndmonnam\$buf$/,   // the engulfing box's square, set by swallowed(1) as an engulfing starts (an import's docrt() while engulfed) and read by swallowed(0) only within it; rndmonnam()'s result buffer
    /^decl\.gg\.gate_str(\.|@|$)/,   // down_gate()'s message words, set by every call before impact_drop() or ship_object() reads them (dokick.c)
    /^decl\.go\.otg_(otmp|temp)$/, /^version\.cscbuf$/, /^decl\.gm\.mhitu_dieroll$/, /^files\.(un)?converted_filename/,   // a save file header's struct sizes, read as it is checked; an attack's d20, set within the attack: no save holds either
];
// the segments before it, which leave their save file or bones in the storage the game starts with
const storage = new InMemoryStorage();
for (const segment of before) {
    const { session: earlier } = await adapter.createSession(launch(segment), { storage });
    for (const key of segmentKeys(segment)) if ((await earlier.step(key)).phase === 'terminal') break;
    await earlier.close();
}
// the original game, to the first command boundary at or after key `stop`
let { session, observation } = await adapter.createSession(config, { storage });
let at = 0;
for (; at < keys.length && (at < stop || observation.phase !== 'command'); at++) observation = await session.step(keys[at]);
if (observation.phase !== 'command') throw new Error('no command boundary reached');
const original = observation;
const A = await dumpState({ skip: args.includes('--all') ? [] : SCRATCH });
const heroLedger = ledger_no(u.uz);
const onWater = !!Is_waterlevel(u.uz);
// the ledgers with a level file: levelMoves keeps the move of files deleted since (entering the
// endgame deletes the dungeon's), which nothing reads
const unfiled = Array.from(svl.level_info, (info, ledger) => ledger).filter((ledger) => ledger > 0 && !(svl.level_info[ledger].flags & LFILE_EXISTS));
session.game.livesnap ??= { gameId: 'game:oracle', seed: config.seed, luaStream: freshStream(config.seed) };
const exportStart = performance.now();
const record = structuredClone(await exportRecord(session.game));
const levelParts = Object.keys(record.game.parts).filter((id) => id.startsWith('level:')).length;
console.log(`export: ${(performance.now() - exportStart).toFixed(0)} ms, ${(JSON.stringify(record).length / 2 ** 20).toFixed(2)} MiB, ${levelParts} level parts`);
if (recordFile) writeFileSync(recordFile, JSON.stringify(record, null, 1));
// an export changes nothing (it reads the other levels into the engine, then puts the engine back)
const changed = stateDifferences(A, await dumpState({ skip: args.includes('--all') ? [] : SCRATCH }), { limit: show });
if (changed) console.log(`THE EXPORT CHANGED THE GAME: ${changed} paths`);
// FIELDS.md writes text as UTF-8 and says nothing of C strings that are not: the export decodes
// such bytes to U+FFFD, so their texts (and their lengths) cannot come back the same
if (JSON.stringify(record).includes('\uFFFD')) console.log('the record has text that is not UTF-8 (U+FFFD): a known limit');
const rest = keys.slice(at, at + then);
const originalRun = [];
for (const key of rest) originalRun.push(await session.step(key));
await session.close();

// the imported game
const opened = await adapter.importLivesnap(structuredClone(record), record.config);
// a reload (phase2/state/FIELDS.md section 0): the imported game's export at once equals the record,
// but for the checkpoint's process-local counters
const again = structuredClone(await opened.session.exportLivesnap());
for (const r of [record, again]) { delete r.game.manifest.checkpoint.inputSequence; delete r.game.manifest.checkpoint.turnSequence; }
const reexport = differences(again, record);
console.log(reexport.length ? `RE-EXPORT DIFFERS at ${reexport.length} paths: ${reexport.slice(0, 4).map(([p, a, b]) => `${p} ${JSON.stringify(a)?.slice(0, 60)} | ${JSON.stringify(b)?.slice(0, 60)}`).join('; ')}` : 'the re-export equals the record');
const B = await dumpState({ skip: args.includes('--all') ? [] : SCRATCH });
console.log(`boundary after key ${at}: import observation ${opened.observation.phase}, ${opened.observation.rng.length} calls`);
const sameScreen = (a, b) => JSON.stringify(a.screen) === JSON.stringify(b.screen);
console.log(`import screen ${sameScreen(opened.observation, original) ? 'equals' : 'DIFFERS from'} the original's`);

const ignore = args.includes('--all') ? [] : SCRATCH;
// and compared only in part: C strings up to their NUL; a level's flags without LFILE_EXISTS (0x04),
// which only says whether its file has been written yet
const PARTS = [
    [/^decl\.(gs\.SAVEF|svp\.plname|svp\.pl_fruit|gf\.ffruit\.fname|gt\.toplines|svk\.killer\.name|svc\.context\.engraving\.text)$|^windows\.status_vals\.\d+@$|\.(bonesinfo|final_resting_place)(\.next)*\.(who|how|when)$/, (v) => (String(v).startsWith('0,') ? '' : String(v).split(',0,')[0])],
    [/^decl\.svl\.level_info\.\d+\.flags$/, (v) => v & ~4],
];
if (!args.includes('--all')) {
    for (const dump of [A, B]) for (const [p, v] of dump) for (const [re, part] of PARTS) if (re.test(p)) dump.set(p, part(v));
}
// Layouts that carry no state, compared as what they hold:
// - tty's message ring (topl.c), as its entries in order from the next-write cursor: where the
//   cursor stands, and each slot's allocated length, are not observable
// - vision.c's two could_see buffers, as the current one: the other is the last turn's, which a
//   load's vision_reset() clears and the first vision_recalc() refills
// - an object's ox, oy where it has no map position (FIELDS.md: position only on the floor,
//   buried, or as a migration's destination): stale values nothing reads
// - a gem's corpsenm: mksobj_init()'s "LOADSTONE hack" 0, or NON_PM on a gem made without it;
//   no 5.0 code reads it (invent.c mergable() compares corpsenm only on corpses, eggs and tins)
// - the room slots past each list's end: only rooms[nroom].hx = -1 (and subrooms[nsubroom].hx)
//   ends the list; level creation's leftovers, which a C load (mkroom.c rest_rooms()) keeps too
// - a region's monster roster past n_monst: m_ids that remove_mon_from_reg() left behind
// - nhcore.lua's hooks other than the tutorial's entry and exit (whose gates are the record's
//   tutorialTransitionAvailable): a hook without a Lua function is marked unavailable at its
//   first call (nhlua.c l_nhcore_call()), without effect
// - the size of the oracle list's block: init_oracles() allocates the file's count, an import the
//   count left; only oracle_loc[0 .. oracle_cnt) is read (rumors.c outoracle(), save_oracles())
// - the message window's curx: the record has no trailing blanks (FIELDS.md "Presentation and
//   the top line"), and the next command key clears the window (cmd.c parse() clear_nhwindow())
// - an engulfed hero's vision row bounds: no square is seen, and the bounds are an empty range
//   either way (COLNO-1..1 after a recalc while engulfed, 0..0 before any since boot)
// - iflags.terrain_typ without the terrainstatus option: the status's terrain cache, which only
//   that option's field reads (botl.c); a game restored at boot keeps 0 until a level change sets it
// - the engraving's stylus when it is hands_obj (a finger), which the record writes as null: read
//   only by the engrave() occupation, after doengrave() sets it
function normalize(dump) {
    const ring = 'wintty.wins.1';
    const rows = dump.get(`${ring}.rows`), cursor = dump.get(`${ring}.maxrow`);
    const text = (v) => (v === undefined ? null : String(v).split(',0,')[0].replace(/,0$/, ''));
    const entries = Array.from({ length: rows }, (_, i) => text(dump.get(`${ring}.data@.${(cursor + i) % rows}@`)));
    for (const p of [...dump.keys()]) if (p.startsWith(`${ring}.data@`) || p.startsWith(`${ring}.datlen@`) || p === `${ring}.maxrow` || p === `${ring}.maxcol`) dump.delete(p);
    entries.forEach((e, i) => dump.set(`${ring}.ring.${i}`, e));
    // each line's move (livesnap/messagemoves.js), by its place in the ring, for lines that are there
    const moves = 'livesnap/messagemoves.lineMoves';
    entries.forEach((e, i) => { if (e) dump.set(`${ring}.ring.${i}.move`, dump.get(`${moves}.slots.${(cursor + i) % rows}`) ?? null); });
    for (const p of [...dump.keys()]) if (p.startsWith(`${moves}.slots.`)) dump.delete(p);
    if (!text(dump.get('decl.gt.toplines'))) dump.delete(`${moves}.top`);   // the move of no line
    // the hero's level file is the insurance copy (save_currentstate()), never read while the hero
    // is there and rewritten as the hero leaves; a C restore rewrites it at the restore's move too
    dump.delete(`livesnap/levelmoves.levelMoves.${heroLedger}`);
    for (const ledger of unfiled) dump.delete(`livesnap/levelmoves.levelMoves.${ledger}`);
    // the bubble the hero's next move may steer: off the Plane of Water a stale pointer, which the
    // arrival's movebubbles() clears before any move reads it (do.c goto_level())
    if (!onWater) for (const p of [...dump.keys()]) if (p.startsWith('mkmaze.hero_bubble')) dump.delete(p);

    // the current buffer is the one gv.viz_array points at (vision_recalc() swaps them; view_from()'s
    // own cs_rows can lag behind while the hero is engulfed)
    const current = String(dump.get('decl.gv.viz_array@')).endsWith('1') ? 1 : 0;
    for (const p of [...dump.keys()]) {
        const m = /^vision\.(could_see\.(\d)|cs_rmin(\d)|cs_rmax(\d))(.*)$/.exec(p);
        if (m) {
            const k = Number(m[2] ?? m[3] ?? m[4]);
            if (k === current) dump.set(`vision.current.${m[1].replace(/\.?\d$/, '').replace(/\.\d$/, '')}${m[2] !== undefined ? m[5] : ''}`, dump.get(p));
            dump.delete(p);
        } else if (/^vision\.cs_(rows|left|right)@$|^decl\.gv\.viz_(array|rmin|rmax)@$/.test(p)) dump.delete(p);
    }

    const OBJ_FLOOR = 1, OBJ_MIGRATING = 5, OBJ_BURIED = 6, GEM_CLASS = 13, MAXNROFROOMS = 40;   // defsym.h, global.h
    // left the tutorial: nhlua.c tutorial(FALSE) makes its transitions unavailable
    const tutorialLeft = String(dump.get('nhlua.nhcore_call_available')).split(',')[NHCORE.ENTER_TUTORIAL] === '0';
    for (const p of [...dump.keys()]) {
        // uprops[0] gathers the slot bits of worn items with no property (worn.c setworn()); no
        // record field holds it, so the import rebuilds it from the worn items. Leaving the tutorial
        // (nhlua.c nhl_gamestate()) re-wears the suspended items, then copies the suspended u over
        // them, so those bits are gone; only a worn ring's are read (do_wear.c Ring_off()), and no
        // ring is worn when the tutorial starts, before the first command
        if (p === 'decl.u.uprops.0.extrinsic' && tutorialLeft) dump.delete(p);
        // the suspended spells, read only while a game is suspended (nhl_gamestate() leaves a copy)
        if (p.startsWith('decl.gg.gmst_spl_book.') && !dump.get('decl.gg.gmst_stored')) dump.delete(p);
        const m = /^(obj:\d+)\.o[xy]$/.exec(p);
        if (m && ![OBJ_FLOOR, OBJ_MIGRATING, OBJ_BURIED].includes(dump.get(`${m[1]}.where`))) dump.delete(p);
        const gem = /^(obj:\d+)\.corpsenm$/.exec(p);
        if (gem && dump.get(`${gem[1]}.oclass`) === GEM_CLASS) dump.delete(p);
        const room = /^decl\.svr\.rooms\.(\d+)\.(.+)$/.exec(p);
        if (room) {
            const i = Number(room[1]), [first, count] = i <= MAXNROFROOMS ? [0, dump.get('decl.svn.nroom')] : [MAXNROFROOMS + 1, dump.get('decl.gn.nsubroom')];
            if (i - first > count || (i - first === count && room[2] !== 'hx')) dump.delete(p);
        }
        if (p === 'decl.svc.context.engraving.stylus' && dump.get(p) === 'obj:0') dump.set(p, null);
        if (p === 'decl.iflags.terrain_typ' && !dump.get('decl.flags.terrainstatus')) dump.delete(p);
        if (p === 'wintty.wins.1.curx' || p === 'decl.svo.oracle_loc.size') dump.delete(p);
        // a shopkeeper's bill past its billct entries: left from settled items, never read (shk.c)
        const bill = /^(monst:\d+\.mextra\.eshk)\.bill\.(\d+)\./.exec(p);
        if (bill && Number(bill[2]) >= dump.get(`${bill[1]}.billct`)) dump.delete(p);
        if (p === 'nhlua.nhcore_call_available') dump.set(p, String(dump.get(p)).split(',').slice(NHCORE.ENTER_TUTORIAL).join(','));
        if (/^vision\.current\.cs_rm(in|ax)$/.test(p) && dump.get('decl.u.uswallow')) dump.delete(p);
        const roster = /^(decl\.gr\.regions@\.\d+)\.monsters@$/.exec(p);
        if (roster) dump.set(p, String(dump.get(p)).split(',').slice(0, dump.get(`${roster[1]}.n_monst`)).join(','));
    }

    // a disguise's mcorpsenm is state only as the disguise's detail (FIELDS.md 6: a stale value is
    // left out, an altar's missing one reads as AM_NONE), and a monster's mextra holding nothing
    // is no mextra (set_mimic_sym() allocates one for a generic egg or tin)
    const DETAIL_OBJECTS = [CORPSE, STATUE, FIGURINE, EGG, TIN, SLIME_MOLD];
    for (const p of [...dump.keys()]) {
        const m = /^(monst:\d+)\.mextra\.mcorpsenm$/.exec(p);
        if (!m) continue;
        const kind = dump.get(`${m[1]}.m_ap_type`) & M_AP.TYPMASK, seen = dump.get(`${m[1]}.mappearance`);
        const altar = kind === M_AP.FURNITURE && seen === S.altar;
        if (altar) dump.set(p, Math.max(dump.get(p), 0));
        else if (!(kind === M_AP.OBJECT && DETAIL_OBJECTS.includes(seen)) || dump.get(p) === NON_PM) dump.set(p, null);
        const arms = [...dump.keys()].filter((q) => q.startsWith(`${m[1]}.mextra.`));
        if (arms.every((q) => dump.get(q) === null)) {
            for (const q of arms) dump.delete(q);
            dump.set(`${m[1]}.mextra`, null);
        }
    }
}
if (!args.includes('--all')) {
    normalize(A);
    normalize(B);
    // a pointer a restore left stale (lib.mjs dumpState) is never followed: what the import holds there is no state
    for (const [p, v] of A) {
        if (v !== 'stale save-file pointer') continue;
        for (const dump of [A, B]) for (const q of [...dump.keys()]) if (q === p || q.startsWith(`${p}@`) || q.startsWith(`${p}.`)) dump.delete(q);
    }
}
// an unplaced branch end (dungeon.c's floating Ludios entrance, dnum n_dgns) keeps a dlevel nothing reads
for (const [p, v] of A) if (/\.end1\.dnum$/.test(p) && v === A.get('decl.svn.n_dgns')) for (const dump of [A, B]) dump.delete(p.replace(/dnum$/, 'dlevel'));
const n = stateDifferences(A, B, { limit: show, ignore });
console.log(`${n} differing paths`);

for (const [i, key] of rest.entries()) {
    const ours = await opened.session.step(key);
    const theirs = originalRun[i];
    if (!sameScreen(ours, theirs) || JSON.stringify(ours.rng) !== JSON.stringify(theirs.rng)) {
        console.log(`continuation differs at key ${i + 1} (${JSON.stringify(key)}): screen ${sameScreen(ours, theirs) ? 'same' : 'differs'}, rng ${ours.rng.length} vs ${theirs.rng.length}`);
        const k = ours.rng.findIndex((c, j) => c !== theirs.rng[j]);
        // --rng-context N: N calls either side of the first different one
        if (k >= 0) for (let j = Math.max(0, k - rngContext); j <= k + rngContext; j++) console.log(`  rng ${j}: ${ours.rng[j]} | original ${theirs.rng[j]}`);
        const text = (o) => o.screen.cells.map((row) => row.map((c) => c.ch).join('').trimEnd());
        const [a, b] = [text(ours), text(theirs)];
        for (let r = 0; r < 24; r++) if (a[r] !== b[r]) console.log(`  row ${r} imported: ${a[r]}\n  row ${r} original: ${b[r]}`);
        console.log(`  keys before: ${JSON.stringify(rest.slice(Math.max(0, i - 12), i + 1).join(''))}`);
        break;
    }
    if (i === rest.length - 1) console.log(`continuation: ${rest.length} keys equal`);
}
if (!rest.length) console.log('continuation: no keys after the boundary');
await opened.session.close();
