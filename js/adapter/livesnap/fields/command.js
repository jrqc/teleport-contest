// js/adapter/livesnap/fields/command.js: CommandContextState (phase2/state/FIELDS.md 12.1): the
// completed-command facts of svc.context, and the gates and caches other C files keep in their
// globals and function statics. The engine object is engineGlobals (decl.js's namespace).
import { enumeration } from '../ruleset.js';
import { get, set } from '../records.js';
import { bool, coord, custom, historicalId, int64, keyOrNull, named, text, noExtensions } from './convert.js';
import { levelIdOf, setLevel } from './ids.js';
import { moduleStatic, setStatic, staticValue } from './engine.js';
import { Ptr } from '../../../crt/mem.js';
import { STALE } from '../../../crt/serial.js';
import { hands_obj } from '../../../nh/decl.js';

const NON_PM = -1;
const xy = (path) => coord(`${path}.x`, `${path}.y`);
/** A live reference (a pointer at `path`). */
const pointer = (path) => custom((e, cx) => cx.ref(get(e, path)), (e, wire, cx) => set(e, path, cx.resolve(wire)));
/**
 * The engraving's stylus: an object of the hero's, or hands_obj, the static object doengrave() uses
 * for a finger, which has no record and is written as null (no stylus). The context is read only by
 * the engrave() occupation, whose doengrave() sets every field first.
 */
const stylus = (path) => custom((e, cx) => (get(e, path) === hands_obj ? null : cx.ref(get(e, path))), (e, wire, cx) => set(e, path, cx.resolve(wire)));
/** M2 trait masks as the ruleset's trait keys, in registry order. */
const traits = (path) => custom(
    (e) => enumeration('migrationTrait').entries.filter((t) => get(e, path) & t.cValue).map((t) => t.key),
    (e, wire) => set(e, path, wire.reduce((mask, k) => mask | enumeration('migrationTrait').valueOf(k), 0)));

// the lock context (lock.c gx.xlock): picktyp is a tool's type while picking, 1 (blade) or 0 while forcing
const PICK_TOOLS = ['skeleton key', 'lock pick', 'credit card'];
const lockMethod = (xlock) => {
    const tool = enumeration('object').byValue.get(xlock.picktyp);
    return PICK_TOOLS.includes(tool) ? { kind: 'picking', tool } : { kind: 'forcing', force: xlock.picktyp ? 'blade' : 'blunt' };
};
/** The map coordinate of struct rm pointer `door`. */
const cellOf = (door, locations) => {
    for (let x = 0; x < locations.length; x++) {
        const y = locations[x].indexOf(door);
        if (y >= 0) return [x, y];
    }
    return null;
};
const LOCK_ATTEMPT = custom(
    (e, cx) => {
        const xlock = e.gx.xlock;
        if (!xlock.box && !xlock.door && !xlock.usedtime) return null;
        return {
            usedTurns: xlock.usedtime, successChance: xlock.chance, method: lockMethod(xlock), magicKey: !!xlock.magic_key,
            box: cx.ref(xlock.box), door: xlock.door ? cellOf(xlock.door, e.svl.level.locations) : null,
        };
    },
    (e, wire, cx) => {
        const xlock = e.gx.xlock;
        const picktyp = wire === null ? 0 : wire.method.kind === 'picking' ? enumeration('object').valueOf(wire.method.tool) : wire.method.force === 'blade' ? 1 : 0;
        Object.assign(xlock, {
            usedtime: wire?.usedTurns ?? 0, chance: wire?.successChance ?? 0, picktyp, magic_key: wire?.magicKey ? 1 : 0,
            box: wire ? cx.resolve(wire.box) : null, door: wire?.door ? e.svl.level.locations[wire.door[0]][wire.door[1]] : null,
        });
    });

// the repeat queue's entries (gc.command_queue[CQ_REPEAT], hack.h CMDQ_*)
const CQ_REPEAT = 1;
const REPEAT_ENTRY = [
    (q) => ({ kind: 'key', character: String.fromCharCode(q.key & 0xff) }),
    (q, cx) => ({ kind: 'command', command: cx.text(q.ec_entry.ef_txt) }),
    (q) => ({ kind: 'direction', direction: { dx: q.dirx, dy: q.diry, dz: q.dirz } }),
    () => ({ kind: 'user input' }),
    (q) => ({ kind: 'integer', value: q.intval }),
];
const repeatCommand = custom(
    (e, cx) => {
        const entries = [];
        for (let q = e.gc.command_queue[CQ_REPEAT]; q; q = q.next) entries.push(REPEAT_ENTRY[q.typ](q, cx));
        return entries;
    },
    (e, wire, cx) => cx.queueRepeat(wire));

/** An achievement prize's object type: the type of the prize the object id names, null while there is none. */
const prizeType = (oid, otyp) => custom(
    (e) => (e.svc.context.achieveo[oid] ? enumeration('object').keyOf(e.svc.context.achieveo[otyp]) : null),
    (e, w) => { e.svc.context.achieveo[otyp] = w === null ? 0 : enumeration('object').valueOf(w); });

const ENGRAVING_TYPES = { none: 0, dust: 1, engraving: 2, burn: 3, mark: 4, blood: 5, headstone: 6 };
const HUNGER = ['satiated', 'not hungry', 'hungry', 'weak', 'fainting', 'fainted', 'starved'];

/** Whether a later move can read align_shift()'s cache: it was made in this move, or in the tutorial's suspended one. */
const alignmentCacheRead = (e) => {
    const move = staticValue('makemon', 'align_shift$oldmoves');
    return move === e.svm.moves || (!!e.gg.gmst_stored && move === e.gg.gmst_moves);
};

export const COMMAND_CONTEXT = {
    wizardCount: 'svc.context.no_of_wizards',
    runMode: custom((e) => enumeration('commandRunMode').keyOf(e.svc.context.run), (e, w) => { e.svc.context.run = enumeration('commandRunMode').valueOf(w); }),
    startingPet: historicalId('monster', 'svc.context.startingpet_mid'),
    startingPetSpecies: keyOrNull('monster', 'svc.context.startingpet_typ', NON_PM),
    currentFruit: custom((e) => (e.svc.context.current_fruit ? `fruit:${e.svc.context.current_fruit}` : null),
        (e, w) => { e.svc.context.current_fruit = w === null ? 0 : Number(w.slice('fruit:'.length)); }),
    mysteriousForceCounter: 'svc.context.mysteryforce',
    randomizedEscapeIntroducer: 'svc.context.rndencode',
    warningLevel: 'svc.context.warnlevel',
    nextAttributeCheckMove: int64('svc.context.next_attrib_check'),
    nextClairvoyanceMove: int64('svc.context.seer_turn'),
    lastSnickersneeMove: int64('svc.context.snickersnee_turn'),
    lastStethoscopeMove: int64('svc.context.stethoscope_seq'),
    makeObjectTrapWarningCount: 'gm.mkot_trap_warn_count',
    tipsShown: int64('svc.context.tips'),
    jingle: text('svc.context.jingle'),
    lockAttempt: LOCK_ATTEMPT,
    digging: {
        effort: 'svc.context.digging.effort',
        level: custom((e) => (e.svc.context.digging.level.dlevel > 0 ? levelIdOf(e.svc.context.digging.level) : null),
            (e, w) => (w === null ? Object.assign(e.svc.context.digging.level, { dnum: 0, dlevel: 0 }) : setLevel(e.svc.context.digging.level, w))),
        position: xy('svc.context.digging.pos'),
        lastDigMove: int64('svc.context.digging.lastdigtime'),
        down: bool('svc.context.digging.down'), chewing: bool('svc.context.digging.chew'),
        warned: bool('svc.context.digging.warned'), quiet: bool('svc.context.digging.quiet'),
    },
    tin: { object: pointer('svc.context.tin.tin'), usedTurns: 'svc.context.tin.usedtime', requiredTurns: 'svc.context.tin.reqtime' },
    spellbook: { object: pointer('svc.context.spbook.book'), remainingDelay: 'svc.context.spbook.delay' },
    takeoff: {
        remainingMask: int64('svc.context.takeoff.mask'), currentMask: int64('svc.context.takeoff.what'),
        remainingDelay: 'svc.context.takeoff.delay', cancelledPuttingOn: bool('svc.context.takeoff.cancelled_don'),
        verb: text('svc.context.takeoff.disrobing'),
    },
    meal: {
        object: pointer('svc.context.victual.piece'), usedTurns: 'svc.context.victual.usedtime',
        requiredTurns: 'svc.context.victual.reqtime', nutritionPerTurnCode: 'svc.context.victual.nmod',
        couldChoke: bool('svc.context.victual.canchoke'), fullWarningGiven: bool('svc.context.victual.fullwarn'),
        eating: bool('svc.context.victual.eating'), resetAtTurnEnd: bool('svc.context.victual.doreset'),
    },
    engraving: {
        text: text('svc.context.engraving.text'),
        // nextc points into text[]: its offset. After a restore it is the save file's stale pointer
        // (crt/serial.js STALE), never followed: only the engraving occupation reads it, and no
        // occupation is restored (doengrave() sets it again): written as 0.
        nextCharacterIndex: custom((e) => (e.svc.context.engraving.nextc && e.svc.context.engraving.nextc !== STALE ? e.svc.context.engraving.nextc.off : 0),
            ({ svc: { context: { engraving } } }, w) => { engraving.nextc = engraving.text[0] ? new Ptr(engraving.text, w) : null; }),
        stylus: stylus('svc.context.engraving.stylus'),
        type: named(ENGRAVING_TYPES, 'svc.context.engraving.type'),
        position: xy('svc.context.engraving.pos'),
        actionCount: 'svc.context.engraving.actionct',
    },
    warningTarget: {
        objectTraits: traits('svc.context.warntype.obj'),
        polymorphedTraits: traits('svc.context.warntype.polyd'),
        species: keyOrNull('monster', 'svc.context.warntype.speciesidx', NON_PM),
    },
    polearm: { lastTarget: pointer('svc.context.polearm.hitmon') },
    splitObjects: { parent: historicalId('object', 'svc.context.objsplit.parent_oid'), child: historicalId('object', 'svc.context.objsplit.child_oid') },
    tribute: { enabled: bool('svc.context.tribute.enabled'), bookStocked: bool('svc.context.tribute.bookstock'), deathNoticed: bool('svc.context.tribute.Deathnotice') },
    novel: {
        object: historicalId('object', 'svc.context.novel.id'),
        passageCount: 'svc.context.novel.count',
        passageIndices: custom((e) => Array.from(e.svc.context.novel.pasg.subarray(0, e.svc.context.novel.count)),
            (e, w) => { e.svc.context.novel.pasg.fill(0); e.svc.context.novel.pasg.set(w); }),
    },
    achievementTracking: {
        minesPrize: historicalId('object', 'svc.context.achieveo.mines_prize_oid'),
        sokobanPrize: historicalId('object', 'svc.context.achieveo.soko_prize_oid'),
        castlePrize: historicalId('object', 'svc.context.achieveo.castle_prize_old'),
        minesPrizeType: prizeType('mines_prize_oid', 'mines_prize_otyp'),
        sokobanPrizeType: prizeType('soko_prize_oid', 'soko_prize_otyp'),
        castlePrizeType: prizeType('castle_prize_old', 'castle_prize_otyp'),
        minetownReached: bool('svc.context.achieveo.minetn_reached'),
    },
    lifeLists: { seenUpClose: int64('svc.context.lifelist.total_seen_upclose'), photographed: int64('svc.context.lifelist.total_photographed') },
    repeatCommand,
    extensions: noExtensions,
    lastPushedBoulder: historicalId('object', 'gb.bldrpush_oid'),
    lastBoulderPushMessageMove: int64('gb.bldrpushtime'),
    lastMonsterCombatNoiseMove: int64('gn.noisetime'),
    lastMonsterCombatNoiseWasFar: bool('gf.far_noise'),
    lastWarningWailMove: int64('gw.wailmsg'),
    lastShopkeeperFollowMessageMove: int64('gf.followmsg'),
    lastShopkeeperPickComplaintMove: moduleStatic('shk', 'pick_pick$pickmovetime', String, Number),
    deferredDecorPending: bool('iflags.defer_decor'),
    // align_shift()'s cache is read only in the move it was made (FIELDS.md 12.1): another move's is
    // neutral. One earlier move is read again: the one the tutorial suspended its game at, for leaving
    // the tutorial sets the clock back to it (nhlua.c nhl_gamestate()) and builds the level it goes to
    // in that move (D45).
    monsterAlignmentCacheMove: custom((e) => String(alignmentCacheRead(e) ? staticValue('makemon', 'align_shift$oldmoves') : 0),
        (e, w) => setStatic('makemon', 'align_shift$oldmoves', Number(w))),
    // the cache's special level: the sp_levchn record (dungeon.c) of that level
    monsterAlignmentCacheSpecialLevel: custom((e) => {
        const special = staticValue('makemon', 'align_shift$lev');
        return alignmentCacheRead(e) && special ? levelIdOf(special.dlevel) : null;
    }, (e, w) => {
        let special = e.svs.sp_levchn;
        while (special && w !== null && levelIdOf(special.dlevel) !== w) special = special.next;
        setStatic('makemon', 'align_shift$lev', w === null ? null : special);
    }),
    lastReportedBurden: custom((e) => enumeration('burden').keyOf(e.go.oldcap), (e, w) => { e.go.oldcap = enumeration('burden').valueOf(w); }),
    inventoryLetterCursor: 'gl.lastinvnr',
    rememberedTravelTarget: custom((e) => (e.iflags.travelcc.x || e.iflags.travelcc.y ? [e.iflags.travelcc.x, e.iflags.travelcc.y] : null),
        (e, w) => { [e.iflags.travelcc.x, e.iflags.travelcc.y] = w ?? [0, 0]; }),
    unsafeWaitWarningCount: 'gd.did_nothing_flag',
    unsafeSearchWarningCount: 'ga.already_found_flag',
    lastHitPosition: xy('gb.bhitpos'),
    lastMonsterCorpseDestroyed: bool('gd.disintegested'),
    savedMealHungerCategory: custom((e) => (staticValue('eat', 'newuhs$saved_hs') ? HUNGER[staticValue('eat', 'newuhs$save_hs')] : null),
        (e, w) => { setStatic('eat', 'newuhs$saved_hs', w === null ? 0 : 1); setStatic('eat', 'newuhs$save_hs', w === null ? 0 : HUNGER.indexOf(w)); }),
    travel: bool('svc.context.travel'),
    firstTravelStep: bool('svc.context.travel1'),
    forceFight: bool('svc.context.forcefight'),
    suppressPickup: bool('svc.context.nopick'),
    madeAmulet: bool('svc.context.made_amulet'),
    monstersMoving: bool('svc.context.mon_moving'),
    heroMovesThisCycle: custom(() => true, () => {}),   // always true at a command boundary (12.1)
    movementInProgress: bool('svc.context.mv'),
    objectBypassesPresent: bool('svc.context.bypasses'),
    doorOpenedThisMonsterTurn: bool('svc.context.door_opened'),
    resumeWish: bool('svc.context.resume_wish'),
};
