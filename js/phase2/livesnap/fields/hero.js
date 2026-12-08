// js/phase2/livesnap/fields/hero.js: the Hero record (phase2/state/FIELDS.md 5.1) and the
// engine fields it is, mostly `u` (struct you, include/you.h).
import { $G } from '../../../nh/globals.js';
import { gu, gy, svc, svs } from '../../../nh/decl.js';
import { A } from '../../../nh/attrib.h.js';
import { NON_PM } from '../../../nh/permonst.h.js';
import { enumeration } from '../ruleset.js';
import { appearance, heroGlyph } from './glyphs.js';
import { bool, coord, custom, int64, key, keyedBy, keyOrNull, named } from './convert.js';
import { levelId, levelIdOf, levelIdOrNull, ref, refList, roomList, setLevel } from './ids.js';

/** One attribute (3.3): its six components in u's six attribs arrays. */
const attribute = (i) => ({
    current: `acurr.a.${i}`, maximum: `amax.a.${i}`, bonus: `abon.a.${i}`,
    exercise: `aexe.a.${i}`, temporary: `atemp.a.${i}`, temporaryTimeout: `atime.a.${i}`,
});
/** The six attributes in one attribs array (AttributeSet, the parked human values). */
const attributeSet = (array) => ({
    strength: `${array}.a.${A.STR}`, intelligence: `${array}.a.${A.INT}`, wisdom: `${array}.a.${A.WIS}`,
    dexterity: `${array}.a.${A.DEX}`, constitution: `${array}.a.${A.CON}`, charisma: `${array}.a.${A.CHA}`,
});

// utotype's bits (include/you.h UTOTYPE_*): how the pending level change goes
const UTOTYPE = { NONE: 0x00, ATSTAIRS: 0x01, FALLING: 0x02, PORTAL: 0x04, RMPORTAL: 0x10, DEFERRED: 0x20 };
/** destinationType (LevelTransition): the independent UTOTYPE bits as a mechanism and two flags. */
const levelTransition = custom(
    (hero) => {
        const bits = hero.utotype;
        if (bits & ~(UTOTYPE.ATSTAIRS | UTOTYPE.FALLING | UTOTYPE.PORTAL | UTOTYPE.RMPORTAL | UTOTYPE.DEFERRED)) throw new RangeError(`livesnap: u.utotype has an unknown bit (${bits})`);
        const mechanism = bits & UTOTYPE.PORTAL ? 'portal' : bits & UTOTYPE.FALLING ? 'falling' : bits & UTOTYPE.ATSTAIRS ? 'stairs' : 'ordinary';
        return { mechanism, removePortal: !!(bits & UTOTYPE.RMPORTAL), deferred: !!(bits & UTOTYPE.DEFERRED) };
    },
    (hero, { mechanism, removePortal, deferred }) => {
        hero.utotype = { ordinary: UTOTYPE.NONE, stairs: UTOTYPE.ATSTAIRS, falling: UTOTYPE.FALLING, portal: UTOTYPE.PORTAL }[mechanism]
            | (removePortal ? UTOTYPE.RMPORTAL : 0) | (deferred ? UTOTYPE.DEFERRED : 0);
    });

// u.usick_type's bits (include/you.h SICK_*)
const SICK = { 'food poisoning': 0x01, illness: 0x02 };
const sicknessKinds = custom(
    (hero) => Object.keys(SICK).filter((kind) => hero.usick_type & SICK[kind]),
    (hero, kinds) => { hero.usick_type = kinds.reduce((bits, kind) => bits | SICK[kind], 0); });

// u.utraptype (include/you.h enum utraptypes), read only while u.utrap is set
const TRAP_KINDS = { none: 0, 'bear trap': 1, pit: 2, web: 3, lava: 4, 'embedded in floor': 5, 'buried ball': 6 };
const heroTrap = custom(
    (hero) => ({ kind: hero.utrap ? named(TRAP_KINDS, 'utraptype').read(hero) : 'none', remainingTurns: hero.utrap }),
    (hero, { kind, remainingTurns }) => { hero.utraptype = TRAP_KINDS[kind]; hero.utrap = remainingTurns; });

// u.uachieved[]: achievements in the order attained, up to a 0; a rank's is negative for a female hero
const RANKS = new Set(['attained rank 1', 'attained rank 2', 'attained rank 3', 'attained rank 4',
    'attained rank 5', 'attained rank 6', 'attained rank 7', 'attained rank 8'].map((name) => enumeration('achievement').byKey.get(name)));
const achievements = custom(
    (hero) => Array.from(hero.uachieved.subarray(0, hero.uachieved.indexOf(0)), (value) => ({
        achievement: enumeration('achievement').keyOf(Math.abs(value)),
        gender: RANKS.has(Math.abs(value)) ? (value < 0 ? 'female' : 'male') : null,
    })),
    (hero, list) => {
        hero.uachieved.fill(0);
        list.forEach(({ achievement, gender }, i) => {
            const value = enumeration('achievement').valueOf(achievement);
            hero.uachieved[i] = gender === 'female' ? -value : value;
        });
    });

// u.weapon_skills[] by skill; u.skill_record[] holds the advances made, in order
const skillState = {
    slots: 'weapon_slots',
    advances: 'skills_advanced',
    advancementHistory: custom(
        (hero) => Array.from(hero.skill_record.subarray(0, hero.skills_advanced), (skill) => enumeration('skill').keyOf(skill)),
        (hero, list) => { hero.skill_record.fill(0); list.forEach((skill, i) => { hero.skill_record[i] = enumeration('skill').valueOf(skill); }); }),
    skills: keyedBy('skill', 'weapon_skills', { current: 'skill', maximum: 'max_skill', advance: 'advance' }),
    twoWeaponing: bool('twoweap'),
};

// svs.spl_book[]: the learned spells, up to the first empty slot (sp_id NO_SPELL, 0)
const spells = custom(
    () => svs.spl_book.filter((spell) => spell.sp_id !== 0).map((spell) => ({
        spell: enumeration('object').keyOf(spell.sp_id), level: spell.sp_lev, knowledge: spell.sp_know,
    })),
    (hero, list) => {
        svs.spl_book.forEach((spell) => { spell.sp_id = 0; spell.sp_lev = 0; spell.sp_know = 0; });
        list.forEach(({ spell, level, knowledge }, i) => {
            Object.assign(svs.spl_book[i], { sp_id: enumeration('object').valueOf(spell), sp_lev: level, sp_know: knowledge });
        });
    });

/** Every equipment slot: a global object pointer ($G) by its wire name. */
const EQUIPMENT = {
    primaryWeapon: 'uwep', secondaryWeapon: 'uswapwep', quiver: 'uquiver', armor: 'uarm', cloak: 'uarmc',
    helmet: 'uarmh', shield: 'uarms', gloves: 'uarmg', boots: 'uarmf', shirt: 'uarmu', amulet: 'uamul',
    leftRing: 'uleft', rightRing: 'uright', facewear: 'ublindf', skin: 'uskin',
};

export const HERO = {
    position: coord('ux', 'uy'),
    previousPosition: coord('ux0', 'uy0'),
    direction: { dx: 'dx', dy: 'dy', dz: 'dz' },
    travelTarget: custom(
        (hero) => (svc.context.travel ? [hero.tx, hero.ty] : null),
        (hero, target) => { if (target) [hero.tx, hero.ty] = target; }),
    level: levelId('uz'),
    previousLevel: levelId('uz0'),
    // u.utolev is u.uz but while a level change is pending (u.utotype set: schedule_goto, do.c)
    destinationLevel: custom(
        (hero) => (hero.utotype ? levelIdOf(hero.utolev) : null),
        async (hero, id) => { if (id === null) Object.assign(hero.utolev, { dnum: hero.uz.dnum, dlevel: hero.uz.dlevel }); else await setLevel(hero.utolev, id); }),
    destinationType: levelTransition,
    cameFromLevel: levelIdOrNull('ucamefrom'),
    moved: bool('umoved'),
    corridorTurnBias: 'last_str_turn',
    movementPoints: 'umovement',
    experience: {
        currentLevel: 'ulevel', highestRecoverableLevel: 'ulevelmax', highestLevelEver: 'ulevelpeak',
        experiencePoints: int64('uexp'), scoreExperience: int64('urexp'),
        levelHpGains: 'uhpinc', levelEnergyGains: 'ueninc',
    },
    health: { current: 'uhp', maximum: 'uhpmax', peakMaximum: 'uhppeak' },
    energy: { current: 'uen', maximum: 'uenmax', peakMaximum: 'uenpeak' },
    polymorph: {
        baseSpecies: key('monster', 'umonster'),
        currentSpecies: key('monster', 'umonnum'),
        chameleonBaseSpecies: keyOrNull('monster', 'mcham', NON_PM),
        currentHp: 'mh', maximumHp: 'mhmax', remainingTurns: 'mtimedone',
        savedHumanCurrentAttributes: attributeSet('macurr'),
        savedHumanMaximumAttributes: attributeSet('mamax'),
        savedHumanGender: named({ male: 0, female: 1 }, 'mfemale'),
        appearance: appearance(() => gy.youmonst),
    },
    attributes: {
        strength: attribute(A.STR), intelligence: attribute(A.INT), wisdom: attribute(A.WIS),
        dexterity: attribute(A.DEX), constitution: attribute(A.CON), charisma: attribute(A.CHA),
    },
    properties: keyedBy('property', 'uprops', { intrinsic: int64('intrinsic'), extrinsic: int64('extrinsic'), blocked: int64('blocked') }),
    visionRanges: { night: 'nv_range', xray: 'xray_range', unblindTelepathy: 'unblind_telepat_range' },
    hunger: {
        nutrition: 'uhunger',
        category: named({ satiated: 0, 'not hungry': 1, hungry: 2, weak: 3, fainting: 4, fainted: 5, starved: 6 }, 'uhs'),
    },
    alignment: {
        type: key('alignment', 'ualign.type', 'cValue'), record: 'ualign.record', abuse: 'ualign.abuse',
        baseOriginal: key('alignment', 'ualignbase.1', 'cValue'), baseCurrent: key('alignment', 'ualignbase.0', 'cValue'),
    },
    luck: { base: 'uluck', carriedBonus: 'moreluck' },
    combatBonuses: {
        toHit: 'uhitinc', damage: 'udaminc', armorClass: 'uac',
        spellProtection: 'uspellprot', spellProtectionRemaining: 'usptime', spellProtectionInterval: 'uspmtime',
    },
    prayer: {
        godAnger: 'ugangr', artifactGifts: 'ugifts', blessing: 'ublessed', blessingCooldown: 'ublesscnt',
        invulnerable: bool('uinvulnerable'), demigodTurns: 'udg_cnt',
    },
    rooms: {
        currentRooms: roomList('urooms'), previousRooms: roomList('urooms0'), enteredRooms: roomList('uentered'),
        currentShops: roomList('ushops'), previousShops: roomList('ushops0'),
        enteredShops: roomList('ushops_entered'), leftShops: roomList('ushops_left'),
    },
    trap: heroTrap,
    swallowing: { active: bool('uswallow'), swallowedTurns: 'uswldtim', stuckTo: ref('ustuck') },
    riding: { steed: ref('usteed'), gallopTurns: 'ugallop', totalRidingTurns: int64('urideturns') },
    punishment: {
        ball: ref('uball', $G), chain: ref('uchain', $G), feltMask: 'bc_felt',
        displayOrder: custom(
            // bc_order (ball.c): BCPOS_DIFFER, BCPOS_CHAIN (the chain on top of the ball), BCPOS_BALL
            (hero) => [[], ['ball', 'chain'], ['chain', 'ball']][hero.bc_order],
            (hero, order) => { hero.bc_order = order.length ? (order[0] === 'ball' ? 1 : 2) : 0; }),
        ballUnderlyingGlyph: heroGlyph('bglyph'),
        chainUnderlyingGlyph: heroGlyph('cglyph'),
    },
    equipment: {
        ...Object.fromEntries(Object.entries(EQUIPMENT).map(([slot, pointer]) => [slot, ref(pointer, $G)])),
        showBashingReminder: custom(() => !!gu.unweapon, (hero, wire) => { gu.unweapon = wire ? 1 : 0; }),
    },
    inventory: refList('invent'),
    skills: skillState,
    spells,
    conduct: {
        animalFood: 'uconduct.unvegetarian', animalProduct: 'uconduct.unvegan', food: 'uconduct.food',
        gnostic: 'uconduct.gnostic', weaponHits: 'uconduct.weaphit', kills: 'uconduct.killer',
        literate: 'uconduct.literate', objectPolymorphs: 'uconduct.polypiles', selfPolymorphs: 'uconduct.polyselfs',
        wishes: 'uconduct.wishes', artifactWishes: 'uconduct.wisharti', historicElbereth: 'uconduct.hf_reserved1',
        sokobanCheats: 'uconduct.sokocheat', petsObtained: 'uconduct.pets',
        reserved1: 'uconduct.reserved1', reserved2: 'uconduct.reserved2', reserved3: 'uconduct.reserved3', reserved4: 'uconduct.reserved4',
    },
    roleplay: {
        blind: bool('uroleplay.blind'), nudist: bool('uroleplay.nudist'), deaf: bool('uroleplay.deaf'),
        pauper: bool('uroleplay.pauper'), rerollEnabled: bool('uroleplay.reroll'),
        bonesFilesLoaded: 'uroleplay.numbones', rerollsUsed: 'uroleplay.numrerolls',
    },
    events: {
        minorOracle: bool('uevent.minor_oracle'), majorOracle: bool('uevent.major_oracle'),
        readTribute: bool('uevent.read_tribute'), questCalled: bool('uevent.qcalled'),
        questExpelled: bool('uevent.qexpelled'), questCompleted: bool('uevent.qcompleted'),
        castleTuneKnowledge: 'uevent.uheard_tune', openedCastleDrawbridge: bool('uevent.uopened_dbridge'),
        invoked: bool('uevent.invoked'), enteredGehennom: bool('uevent.gehennom_entered'),
        handOfElbereth: 'uevent.uhand_of_elbereth', demigod: bool('uevent.udemigod'),
        vibratingSquare: bool('uevent.uvibrated'), ascended: bool('uevent.ascended'), amuletWish: bool('uevent.amulet_wish'),
    },
    possessions: {
        amulet: bool('uhave.amulet'), bell: bool('uhave.bell'), book: bool('uhave.book'),
        candelabrum: bool('uhave.menorah'), questArtifact: bool('uhave.questart'),
    },
    achievements,
    mortality: 'umortality',
    graveAriseSpecies: keyOrNull('monster', 'ugrave_arise', NON_PM),
    moneyAtStart: int64('umoney0'),
    vaultTurns: 'uinvault',
    sleepStartMove: int64('usleep'),
    lycanthropeSpecies: keyOrNull('monster', 'ulycn', NON_PM),
    sicknessKinds,
    confuseMonsterCharges: 'umconf',
    creamBlindnessTurns: 'ucreamed',
    inWater: bool('uinwater'),
    canSenseUnsafeFood: bool('uedibility'),
    lastCleansedMove: int64('ucleansed'),
    buried: bool('uburied'),
    undetected: bool('uundetected'),
    handedness: named({ 'right-handed': 0, 'left-handed': 1 }, 'uhandedness'),
    extensions: custom(() => ({}), () => {}),
};

