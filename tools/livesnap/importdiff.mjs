#!/usr/bin/env node
// tools/livesnap/importdiff.mjs: the import's state oracle. Plays a game to a command boundary,
// dumps the whole engine state (every module's statics, $G, the monsters and objects by id),
// exports the game (js/phase2/livesnap/export.js exportRecord), imports that record into a fresh
// game and dumps again: every path that differs is state the record or the import misses. Then
// both games play on with the same keys, and their screens and PRNG calls are compared.
//   node tools/livesnap/importdiff.mjs                          the kit example's game 1 (boundary 6)
//   node tools/livesnap/importdiff.mjs KIND SEED KEYS [--then N] a fuzz recipe's first segment after KEYS keys
//   --show N (differing paths to print, 60)   --all (no default filters)
import { example, dumpState, stateDifferences } from './lib.mjs';
import { gen } from '../fuzz/gen.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback) => (args.includes(name) ? Number(args[args.indexOf(name) + 1]) : fallback);
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--') && args[i - 1] !== '--all'));
const show = flag('--show', 60);
const then = flag('--then', 40);

let config, keys, stop;
if (positional.length >= 3) {
    const [kind, seed, count] = positional;
    const segment = gen(kind, Number(seed)).segments[0];
    config = { seed: segment.seed, datetime: segment.datetime, tzOffset: segment.tzOffset ?? 0, nethackrc: segment.nethackrc, configfile_path: segment.configfile_path };
    keys = [...segment.moves.replace(/\r/g, '\n')];
    stop = Number(count);
} else {
    config = example.segments[0].config;
    keys = [...example.segments[0].keys, ...example.segments[1].keys];
    stop = example.segments[0].keys.length;
}

const adapter = await import('../../phase2-adapter.mjs');
const { exportRecord } = await import('../../js/phase2/livesnap/export.js');
const { freshStream } = await import('../../js/phase2/livesnap/state.js');

// the state, less what play never reads before writing it, or reads only in debugging text, and
// what a C load (restore.c) does not carry either; each checked in js/nh:
const SCRATCH = [
    /^hacklib\.visctrl/, /^hack\.in_rooms\$buf/, /^decl\.gc\.cvt_buf/, /^calendar\.yyyymmddhhmmss/,   // static result buffers
    /^rect\./, /^sp_lev\.SpLev_Map/, /^decl\.g[mntvx]\.(made_branch|m(in|ax)_r[xy]|n_loc_filled|tb[xy]|vault_[xy]|xstart)$/,   // level creation's
    /^decl\.gg\.g(typ|x|y)$/, /^\$G\.morc$/, /^wintty\.wins\.0\.cur[xy]$/, /^wintty\.wins\.2\.cur[xy]$/, /^decl\.gv\.vis$/,
    /^getline\.suppress_history$/, /^getpos\.defaultHiliteState$/, /^decl\.gp\.p_aligntyp$/, /^makemon\.align_shift\$oldmoves$/,
    /^botl\.cache_/, /^termcap\.tty_delay_output\$no_delay$/, /^decl\.gn\.now_or_before_idx$/,
    /^decl\.u\.t[xy]$/,   // Hero.travelTarget: read only while travelling (FIELDS.md), never at a command boundary
    /^cmd\.lock_mouse_buttons/,   // getpos()'s copy of gc.Cmd.mousebtn, restored when it returns
    /^(objnam\.obufs|objnam\.obufidx|do_name\.nextmbuf|pager\.do_screen_description\$look_buf|wintty\.compress_str\$cbuf|invent\.xprname\$li|version\.rt_opts)/,   // rotating and static buffers
    /^decl\.g[ixy]\.(invbuf|invbufsiz|you_buf|you_buf_siz|xnamep)/,   // grown scratch buffers
    /^decl\.gs\.saved_pline/,   // the dumplog's last messages: written to the dumplog only, which a C load drops too
    /^invent\.loot_classify\$armcat$/, /^decl\.gc\.cached_pickinv_win$/, /^wintty\.wins\.([4-9]|\d\d)(\.|$)/,   // a table built at first use; windows kept for reuse
    /^decl\.g[ft]\.(false|true)_rumor_/,   // rumors.c's file offsets, found at the first rumor
    /^decl\.gh\.hitmsg_/,   // mhitu.c: "again" joins one monster's consecutive attacks within its turn
    /^eat\.newuhs\$save_hs$/, /^\$G\.nomux_anim_id$/,   // read only while a meal goes on; the capture's frame counter
    /^\$G\.ttyDisplay\.dismiss_more$/, /^wintty\.wins\.2\.data/,   // tty port state (its status window's text), which a C load resets too
    /^decl\.gv\.viz_(array|rmin|rmax)@$/,   // aliases of vision.c's current buffers, compared below
    /^decl\.gm\.maploc$/, /^decl\.gp\.propellor$/, /^decl\.gd\.domove_succeeded$/, /^display\.tgfirst/,   // set before every read
    /^cmd\.extcmds_match\$retmatchlist$/, /^invent\.dfeature_at\$altbuf$/, /^do_wear\.(Narmorpieces|armoroff\$offdelaybuf)$/,
    /^pickup\.add_valid_menu_class\$vmc_count$/, /^decl\.gv\.valid_menu_classes$/, /^decl\.gc\.class_filter$/,   // reset as a menu is built
    /^decl\.gn\.nambuf$/, /^hacklib\.s_suffix\$buf$/, /^mkroom\.shrine_pos\$buf\./,   // static result buffers
    /^polyself\.uasmon_generation$/,   // compared only within one call of polymon()
    /\.mextra\.eshk\.bill_p$/,   // null before the hero first enters; a C load points it at bill[0] (shk.c restshk()) /^hacklib\.ing_suffix\$buf$/, /^cmd\.doc_extcmd_flagstr\$Abuf$/,
    /^decl\.go\.occtxt/, /^cmd\.timed_occ_fn$/, /^pray\.turn_undead_range$/,   // an occupation's, gone at a command boundary
    /^decl\.go\.objs_deleted$/,   // objects freed at the end of the move, which nothing reads before
    /^makemon\.align_shift\$lev/,   // the alignment cache's level (the record keeps it only for its own move: command.js)
    /^makemon\.(mongen_order|mclass_maxf|mongen_order_init)$/,   // mkclass()'s order, built from mons[] at first use
    /^decl\.gs\.smeq$/, /^decl\.g[xy]\.[xy]size$/, /^sp_lev\.(splev_init_present|get_unpacked_coord)/, /^rnd\.rng_caller_/,   // level creation's; the PRNG log's caller
    /^decl\.go\.opt_(phase|initial|from_file)$/, /^options\.opt_set_in_config$/, /^decl\.gd\.done_seq$/,   // option-setting state (phase, parseoptions()'s flags, #saveoptions' marks), the fuzzer's death count: a C load has its boot's
    /^decl\.gs\.somebody_can_move$/, /^decl\.gl\.last_command_count$/,   // set before every read (movemon(), rhack())
    /^decl\.iflags\.getloc_travelmode$/, /^decl\.gd\.domove_attempting$/,   // in no record or save (an iflags, a prefix's move bits): a C load has 0
    /^decl\.iflags\.in_lua$/,   // read only while a config file is parsed (cfgfiles.c); a C load leaves the boot's Lua init's TRUE
    /^decl\.gl\.lua_(ver|copyright)$/, /^mail\.laststattime$/, /^decl\.gb\.bl_hilite_moves$/,   // filled at first use; status hilite timing (presentation, reset by a C load)
    /^decl\.gc\.cmd_(key|bind)/, /^mon\.itermon/, /^decl\.gb\.bones$/,   // set before every read
    /^decl\.gb\.blstats/,   // the status's last values: the first bot() after a load redraws every field
    /^rnd\.(rng_logfile|rng_call_count)/, /^nhlua\.nhl_rnglog/, /^termcap\.nomux/,   // logs and output buffers
    /^decl\.gg\.glyph_reset_timestamp$/, /^decl\.svc\.context\.tribute\.tributesz$/,   // written, never read
    /\.mextra\.e[a-z]+\.parentmid$/,   // a clobber check's cookie, which a reader rebuilds from parentMonster (FIELDS.md section 6)
    /^decl\.gp\.petname_used$/, /^decl\.gl\.lua_sid$/, /^topl\.tty_getmsghistory\$nxtidx$/,   // reset by a C load too
    /^decl\.svl\.level_info\.0\.flags$/,   // the insurance file, written at the next level change
    /^nhlua\.nhcore_call_available$/,   // a missing Lua hook is marked unavailable at its first call, without effect
    /^questpgr\.questlua$|^decl\.gl\.luathemes/,   // Lua state addresses
];
// the original game, to the first command boundary at or after key `stop`
let { session, observation } = await adapter.createSession(config);
let at = 0;
for (; at < keys.length && (at < stop || observation.phase !== 'command'); at++) observation = await session.step(keys[at]);
if (observation.phase !== 'command') throw new Error('no command boundary reached');
const original = observation;
const A = await dumpState({ skip: args.includes('--all') ? [] : SCRATCH });
session.game.livesnap ??= { gameId: 'game:oracle', seed: config.seed, luaStream: freshStream(config.seed) };
const record = structuredClone(await exportRecord(session.game));
const rest = keys.slice(at, at + then);
const originalRun = [];
for (const key of rest) originalRun.push(await session.step(key));
await session.close();

// the imported game
const opened = await adapter.importLivesnap(record, record.config);
const B = await dumpState({ skip: args.includes('--all') ? [] : SCRATCH });
console.log(`boundary after key ${at}: import observation ${opened.observation.phase}, ${opened.observation.rng.length} calls`);
const sameScreen = (a, b) => JSON.stringify(a.screen) === JSON.stringify(b.screen);
console.log(`import screen ${sameScreen(opened.observation, original) ? 'equals' : 'DIFFERS from'} the original's`);

const ignore = args.includes('--all') ? [] : SCRATCH;
// and compared only in part: C strings up to their NUL; a level's flags without LFILE_EXISTS (0x04),
// which only says whether its file has been written yet
const PARTS = [
    [/^decl\.(gs\.SAVEF|svp\.plname|svp\.pl_fruit|gt\.toplines|svk\.killer\.name)$/, (v) => (String(v).startsWith('0,') ? '' : String(v).split(',0,')[0])],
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
function normalize(dump) {
    const ring = 'wintty.wins.1';
    const rows = dump.get(`${ring}.rows`), cursor = dump.get(`${ring}.maxrow`);
    const text = (v) => (v === undefined ? null : String(v).split(',0,')[0].replace(/,0$/, ''));
    const entries = Array.from({ length: rows }, (_, i) => text(dump.get(`${ring}.data@.${(cursor + i) % rows}@`)));
    for (const p of [...dump.keys()]) if (p.startsWith(`${ring}.data@`) || p.startsWith(`${ring}.datlen@`) || p === `${ring}.maxrow` || p === `${ring}.maxcol`) dump.delete(p);
    entries.forEach((e, i) => dump.set(`${ring}.ring.${i}`, e));

    const current = String(dump.get('vision.cs_rows@')).endsWith('1') ? 1 : 0;
    for (const p of [...dump.keys()]) {
        const m = /^vision\.(could_see\.(\d)|cs_rmin(\d)|cs_rmax(\d))(.*)$/.exec(p);
        if (m) {
            const k = Number(m[2] ?? m[3] ?? m[4]);
            if (k === current) dump.set(`vision.current.${m[1].replace(/\.?\d$/, '').replace(/\.\d$/, '')}${m[2] !== undefined ? m[5] : ''}`, dump.get(p));
            dump.delete(p);
        } else if (/^vision\.cs_(rows|left|right)@$/.test(p)) dump.delete(p);
    }

    const OBJ_FLOOR = 1, OBJ_MIGRATING = 5, OBJ_BURIED = 6;
    for (const p of [...dump.keys()]) {
        const m = /^(obj:\d+)\.o[xy]$/.exec(p);
        if (m && ![OBJ_FLOOR, OBJ_MIGRATING, OBJ_BURIED].includes(dump.get(`${m[1]}.where`))) dump.delete(p);
    }
}
if (!args.includes('--all')) { normalize(A); normalize(B); }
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
        if (k >= 0) console.log(`  rng ${k}: ${ours.rng[k]} | original ${theirs.rng[k]}`);
        const text = (o) => o.screen.cells.map((row) => row.map((c) => c.ch).join('').trimEnd());
        const [a, b] = [text(ours), text(theirs)];
        for (let r = 0; r < 24; r++) if (a[r] !== b[r]) console.log(`  row ${r} imported: ${a[r]}\n  row ${r} original: ${b[r]}`);
        console.log(`  keys before: ${JSON.stringify(rest.slice(Math.max(0, i - 12), i + 1).join(''))}`);
        break;
    }
    if (i === rest.length - 1) console.log(`continuation: ${rest.length} keys equal`);
}
await opened.session.close();
