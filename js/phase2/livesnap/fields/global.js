// js/phase2/livesnap/fields/global.js: the global part's small records (phase2/state/FIELDS.md
// 4.2 to 4.6): identities, time, the PRNG streams, the player and the gameplay flags.
import { def_oc_syms } from '../../../nh/drawing.js';
import { enumeration } from '../ruleset.js';
import { get, set } from '../records.js';
import { bool, constant, custom, int64, key, named, text } from './convert.js';
import { moduleStatic, staticValue } from './engine.js';

// The global records' tables read one engine object, the namespace of the engine's homes
// (js/phase2/livesnap/global.js engineHomes: decl.js's structs, $G, the statics) and `state`,
// what the Livesnap session keeps beside the engine (state.js).

// ---- 4.2 IdentityState and 4.3 TimeState ----
// The game id is no engine fact: an imported record's is kept (state.gameId), as FIELDS.md asks
// ("retained unchanged by all copies"); a game started here has its own.
export const IDENTITY = {
    gameId: 'state.gameId',
    heroSequence: int64('gh.hero_seq'),
    nextDungeonBranch: moduleStatic('dungeon', 'add_branch$branch_id', String, Number),
    nextEntity: int64('svc.context.ident'),
    // every NetHack 5.0 light belongs to an object, a monster or the hero (FIELDS.md 4.2)
    nextLightSource: custom((e) => String(e.svc.context.ident), () => {}),
    nextTimer: int64('svt.timer_id'),
};

/** A time_t (seconds) as the canonical UTC instant 'YYYY-MM-DDTHH:mm:ssZ', and back. */
const instant = (path) => custom(
    (e) => new Date(get(e, path) * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    (e, wire) => set(e, path, Date.parse(wire) / 1000));

export const TIME = {
    birthDatetime: instant('$G.ubirthday'),
    elapsedSimulationSeconds: constant('0'),   // the clock is pinned at config.datetime
    moves: int64('svm.moves'),
    realTimeSeconds: int64('urealtime.realtime'),
    turnSequence: custom((e) => String(e.svm.moves), () => {}),   // process-local (FIELDS.md 0)
};

// ---- 4.4 RngState: the ISAAC64 contexts of rnd.c's rnglist[] (CORE 0, DISP 1) ----
const hex = (word) => word.toString(16).padStart(16, '0');
const word = (wire) => BigInt(`0x${wire}`);
const ISAAC64 = { algorithm: 'isaac64', algorithmVersion: 1, wordEncoding: 'u64-lower-hex-16' };

/** An ISAAC64 context ({ a, b, c, n, m, r }, js/isaac64.js) as an RngStream. */
export const streamRecord = (ctx) => ({
    ...ISAAC64, accumulator: hex(ctx.a), lastResult: hex(ctx.b), counter: hex(ctx.c), remaining: ctx.n,
    memory: ctx.m.map(hex), results: ctx.r.map(hex),
});
/** Puts RngStream `wire` into ISAAC64 context `ctx`. */
export function intoStream(ctx, wire) {
    Object.assign(ctx, { a: word(wire.accumulator), b: word(wire.lastResult), c: word(wire.counter), n: wire.remaining });
    wire.memory.forEach((w, i) => { ctx.m[i] = word(w); });
    wire.results.forEach((w, i) => { ctx.r[i] = word(w); });
}
const stream = (index) => custom(
    () => streamRecord(staticValue('rnd', 'rnglist')[index].rng_state.$ctx),
    (e, wire) => intoStream(staticValue('rnd', 'rnglist')[index].rng_state.$ctx, wire));

export const RNG = {
    core: stream(0),
    display: stream(1),
    // the reserved Lua stream no gameplay draws from: a fresh one, seeded from config.seed (FIELDS.md 4.4)
    lua: custom((e) => streamRecord(e.state.luaStream), (e, wire) => intoStream(e.state.luaStream, wire)),
};

// ---- 4.5 PlayerIdentity ----
// preferred_pet's characters (options.c) and the species they name; the rc file's pettype is
// what an import keeps (FIELDS.md 4.5)
const PETS = { d: 'little dog', c: 'kitten', h: 'pony' };
export const PLAYER = {
    alignment: key('alignment', 'flags.initalign'),
    catName: text('gc.catname'),
    characterCode: text('svp.pl_character'),
    dogName: text('gd.dogname'),
    fruitName: text('svp.pl_fruit'),
    gameSeed: custom((e) => String(e.state.seed), (e, wire) => { e.state.seed = Number(wire); }),
    gender: key('gender', 'flags.female'),
    horseName: text('gh.horsename'),
    initialGender: key('gender', 'flags.initgend'),
    name: text('svp.plname'),
    preferredPet: custom((e) => PETS[String.fromCharCode(e.gp.preferred_pet)] ?? null, () => {}),
    race: key('race', 'flags.initrace'),
    role: key('role', 'flags.initrole'),
};

// ---- 4.6 GameplayFlags ----
// the class orders are object class numbers (flags.inv_order) or symbols (flags.pickup_types)
const classOrder = (path) => custom(
    (engine) => Array.from(get(engine, path).subarray(0, get(engine, path).indexOf(0)), (c) => enumeration('objectClass').keyOf(c)),
    (engine, wire) => { const a = get(engine, path); a.fill(0); wire.forEach((k, i) => { a[i] = enumeration('objectClass').valueOf(k); }); });
const SUPPRESS_ALERT_PARTS = [24, 16, 8];   // FEATURE_NOTICE_VER(major, minor, patch)
const DISCLOSE = { '-': 'never', '+': 'always', y: 'prompt yes', n: 'prompt no', '#': 'always choose order', '?': 'prompt choose order' };
const DISCLOSE_SLOTS = ['inventory', 'attributes', 'vanquished', 'genocided', 'conduct', 'overview'];
const LAYOUTS = ['vi', 'vi with y-z swap', 'numeric keypad', 'numeric keypad with pc compatibility', 'phone keypad', 'phone keypad with pc compatibility'];

export const GAMEPLAY_FLAGS = {
    acoustics: bool('flags.acoustics'), autoDig: bool('flags.autodig'), autoQuiver: bool('flags.autoquiver'),
    autoOpen: bool('flags.autoopen'), beginner: bool('flags.beginner'), mailEnabled: bool('flags.biff'),
    bonesEnabled: bool('flags.bones'), confirmTameAttack: bool('flags.confirm'), debugMode: bool('flags.debug'),
    exploreMode: bool('flags.explore'), helpEnabled: bool('flags.help'), tipsEnabled: bool('flags.tips'),
    tutorialEnabled: bool('flags.tutorial'), ignoreInterrupts: bool('flags.ignintr'),
    insuranceCheckpoint: bool('flags.ins_chkpt'), constantInventoryLetters: bool('flags.invlet_constant'),
    mentionDecor: bool('flags.mention_decor'), mentionWalls: bool('flags.mention_walls'), timedDelay: bool('flags.nap'),
    pickupDropped: custom(({ flags: f }) => !f.nopick_dropped, ({ flags: f }, wire) => { f.nopick_dropped = wire ? 0 : 1; }),
    pickup: bool('flags.pickup'), pickupStolen: bool('flags.pickup_stolen'), pickupThrown: bool('flags.pickup_thrown'),
    pushOldWeapon: bool('flags.pushweapon'), quickFarsight: bool('flags.quick_farsight'),
    restOnSpace: bool('flags.rest_on_space'), safePet: bool('flags.safe_dog'), safeWait: bool('flags.safe_wait'),
    armorStatus: bool('flags.armorstatus'), darkRoom: bool('flags.dark_room'), goldUsesUnknownClass: bool('flags.goldX'),
    implicitUncursed: bool('flags.implicit_uncursed'), litCorridor: bool('flags.lit_corridor'),
    showOwnScores: bool('flags.end_own'), showExperience: bool('flags.showexp'), showScore: bool('flags.showscore'),
    showVersion: bool('flags.showvers'), silentBell: bool('flags.silent'), sortInventory: bool('flags.sortpack'),
    sparkleEffects: bool('flags.sparkle'), standoutMore: bool('flags.standout'), terrainStatus: bool('flags.terrainstatus'),
    showTime: bool('flags.time'), tombstone: bool('flags.tombstone'), verboseCombat: bool('flags.verbose'),
    weaponStatus: bool('flags.weaponstatus'), showHeroAsRace: bool('flags.showrace'),
    travelCommandEnabled: bool('flags.travelcmd'), fruitCreated: bool('flags.made_fruit'),
    commandAssistance: bool('iflags.cmdassist'), fireAssist: bool('iflags.fireassist'),
    autoDescribe: bool('iflags.autodescribe'), statusUpdates: bool('iflags.status_updates'),
    accessibleMessages: bool('a11y.accessiblemsg'), combineMetaEscape: bool('iflags.altmeta'),
    eightBitInput: bool('iflags.wc_eight_bit_input'), extendedCommandMenu: bool('iflags.extmenu'),
    inventorySelectionMenus: bool('iflags.force_invmenu'), locationCommandMenu: bool('iflags.herecmd_menu'),
    queryMenus: bool('iflags.query_menu'), popupDialogs: bool('iflags.wc_popup_dialog'),
    showDamageMessages: bool('iflags.showdamage'), showPriceQuotes: bool('iflags.pricequotes'),
    announceMonsterSpots: bool('a11y.mon_notices'), announceMonsterMovement: bool('a11y.mon_movement'),
    announceMapChanges: bool('a11y.glyph_updates'),
    paranoidConfirmations: int64('flags.paranoia_bits'),
    versionComponents: int64('flags.versinfo'),
    autoUnlockActions: int64('flags.autounlock'),
    pileLimit: 'flags.pile_limit',
    scoreListTop: 'flags.end_top',
    scoreListAround: 'flags.end_around',
    messageHistoryLimit: 'iflags.msg_history',
    pickupBurden: key('burden', 'flags.pickup_burden'),
    vanquishedSort: custom(({ flags: f }) => enumeration('vanquishedSort').entries[f.vanq_sortmode].key,
        ({ flags: f }, wire) => { f.vanq_sortmode = enumeration('vanquishedSort').entries.findIndex((e) => e.key === wire); }),
    selectedPantheon: key('pantheon', 'flags.pantheon'),
    suppressAlertsBefore: custom(
        ({ flags: f }) => (f.suppress_alert ? SUPPRESS_ALERT_PARTS.map((shift) => (f.suppress_alert >> shift) & 0xff).join('.') : ''),
        ({ flags: f }, wire) => { f.suppress_alert = wire ? wire.split('.').reduce((v, part, i) => v | (Number(part) << SUPPRESS_ALERT_PARTS[i]), 0) : 0; }),
    discoverySort: named({ 'discovery order': 'o'.charCodeAt(0), 'loot order': 's'.charCodeAt(0), 'alphabetical within class': 'c'.charCodeAt(0), 'alphabetical across classes': 'a'.charCodeAt(0) }, 'flags.discosort'),
    lootSort: named({ none: 'n'.charCodeAt(0), loot: 'l'.charCodeAt(0), full: 'f'.charCodeAt(0) }, 'flags.sortloot'),
    inventoryClassOrder: classOrder('flags.inv_order'),
    pickupClasses: custom(
        ({ flags: f }) => Array.from(f.pickup_types.subarray(0, f.pickup_types.indexOf(0)), (sym) => classOfSymbol(sym)),
        ({ flags: f }, wire) => { f.pickup_types.fill(0); wire.forEach((k, i) => { f.pickup_types[i] = symbolOfClass(k); }); }),
    menuStyle: key('menuStyle', 'flags.menu_style'),
    lootLetterStyle: named({ 'object/inventory/both': 0, 'a/b/c': 1 }, 'flags.lootabc'),
    runDisplayMode: key('runDisplayMode', 'flags.runmode'),
    disclosurePolicy: custom(
        ({ flags: f }) => Object.fromEntries(DISCLOSE_SLOTS.map((slot, i) => [slot, DISCLOSE[String.fromCharCode(f.end_disclose[i])]])),
        ({ flags: f }, wire) => DISCLOSE_SLOTS.forEach((slot, i) => {
            f.end_disclose[i] = Object.keys(DISCLOSE).find((c) => DISCLOSE[c] === wire[slot]).charCodeAt(0);
        })),
    directionKeyLayout: custom(
        ({ iflags: i }) => LAYOUTS[(i.num_pad ? 2 : 0) + i.num_pad_mode],
        ({ iflags: i }, wire) => { const n = LAYOUTS.indexOf(wire); i.num_pad = n >= 2 ? 1 : 0; i.num_pad_mode = n >= 2 ? n - 2 : n; }),
    menuInvertBehavior: named({ 'toggle every row': 0, 'skip protected rows when selecting': 1, 'never toggle protected rows': 2 }, 'iflags.menuinvertmode'),
    previousMessageDisplay: named({ 'single message': 's'.charCodeAt(0), combination: 'c'.charCodeAt(0), 'full history': 'f'.charCodeAt(0), 'reversed history': 'r'.charCodeAt(0) }, 'iflags.prevmsg_window'),
    autopickupExceptions: custom(() => [], () => {}),
    messageRules: custom(() => [], () => {}),
    commandBindings: custom(() => [], () => {}),
    commandAutocompletions: custom(() => [], () => {}),
};

// flags.pickup_types holds the classes' symbols (def_oc_syms, drawing.c)
const classOfSymbol = (sym) => enumeration('objectClass').keyOf(Array.from(def_oc_syms, (c) => c.sym).indexOf(sym));
const symbolOfClass = (wireKey) => def_oc_syms[enumeration('objectClass').valueOf(wireKey)].sym;
