// js/phase2/livesnap/fields/knowledge.js: what the player knows and what the game has used up
// (phase2/state/FIELDS.md 11.2 KnowledgeState, 11.3 ProgressState, 11.4 StaticOverlays): the
// object types (objects[]), discoveries (svd.disco[]), the overview (svm.mapseenchn), the
// monster species (svm.mvitals[]), the artifacts and the quest.
import { cstrToText } from '../../../crt/mem.js';
import { svb } from '../../../nh/decl.js';
import { obj_descr } from '../../../nh/objects.js';
import { enumeration } from '../ruleset.js';
import { bool, custom, key, named, text } from './convert.js';

// ---- 11.2: one ObjectTypeKnowledge per object type (struct objclass) ----
const NEVER_SEEN = (min, max) => min > max;   // shk.c starts the bounds at 0UL - 1 and 0
const UNSEEN = { min: 18446744073709551615n, max: 0 };
/** A price bound pair `min`/`max` of objclass: the two wire bounds, both null while unseen. */
const priceBound = (min, max, which) => custom(
    (oc) => (NEVER_SEEN(oc[min], oc[max]) ? null : String(oc[which])),
    (oc, wire) => { oc[which] = wire === null ? UNSEEN[which === min ? 'min' : 'max'] : Number(wire); });
export const OBJECT_KNOWLEDGE = {
    nameKnown: bool('oc_name_known'),
    encountered: bool('oc_encountered'),
    userName: custom((oc, cx) => (oc.oc_uname ? cx.text(oc.oc_uname) : null), (oc, wire, cx) => cx.callObjectType(oc, wire)),
    sellPriceMinimumSeen: priceBound('oc_sell_minseen', 'oc_sell_maxseen', 'oc_sell_minseen'),
    sellPriceMaximumSeen: priceBound('oc_sell_minseen', 'oc_sell_maxseen', 'oc_sell_maxseen'),
    buyPriceMinimumSeen: priceBound('oc_buy_minseen', 'oc_buy_maxseen', 'oc_buy_minseen'),
    buyPriceMaximumSeen: priceBound('oc_buy_minseen', 'oc_buy_maxseen', 'oc_buy_maxseen'),
};

// ---- 11.2 LevelMemory: a mapseen record ----
// msalign: MSA_NONE 0 (none, or several), then Amask2msa(): chaotic 1, neutral 2, lawful 3 (align.h)
const MSA_ALIGNMENTS = [null, 'chaotic', 'neutral', 'lawful'];
const SHOPBASE = 14;   // the first shop room type (mkroom.h)
const shopType = custom(
    (feat) => (feat.shoptype === 0 ? null : feat.shoptype === SHOPBASE - 1 ? 'untended' : enumeration('roomType').keyOf(feat.shoptype)),
    (feat, wire) => { feat.shoptype = wire === null ? 0 : wire === 'untended' ? SHOPBASE - 1 : enumeration('roomType').valueOf(wire); });
export const LEVEL_MEMORY = {
    features: {
        fountains: 'feat.nfount', sinks: 'feat.nsink', altars: 'feat.naltar', thrones: 'feat.nthrone',
        graves: 'feat.ngrave', trees: 'feat.ntree', water: 'feat.water', lava: 'feat.lava', ice: 'feat.ice',
        shops: 'feat.nshop', temples: 'feat.ntemple',
        altarAlignment: custom((m) => MSA_ALIGNMENTS[m.feat.msalign], (m, wire) => { m.feat.msalign = MSA_ALIGNMENTS.indexOf(wire); }),
        shopType: custom((m, cx) => shopType.read(m.feat, cx), (m, wire, cx) => shopType.write(m.feat, wire, cx)),
    },
    flags: {
        notReachable: bool('flags.notreachable'), forgotten: bool('flags.forgot'), knownBones: bool('flags.knownbones'),
        oracle: bool('flags.oracle'), sokobanSolved: bool('flags.sokosolved'), bigRoom: bool('flags.bigroom'),
        castle: bool('flags.castle'), castleTuneKnown: bool('flags.castletune'), valley: bool('flags.valley'),
        sanctum: bool('flags.msanctum'), ludios: bool('flags.ludios'), rogueLevel: bool('flags.roguelevel'),
        questSummons: bool('flags.quest_summons'), questing: bool('flags.questing'),
        vibratingSquare: bool('flags.vibrating_square'),
    },
    customName: custom((m, cx) => (m.custom ? cx.text(m.custom) : null), (m, wire, cx) => cx.annotateLevel(m, wire)),
    rooms: custom((m) => Array.from(m.msrooms, (r, i) => [r, i]).filter(([r]) => r.seen || r.untended)
        .map(([r, i]) => ({ room: `room:${i}`, seen: !!r.seen, untended: !!r.untended })),
    (m, wire) => wire.forEach(({ room, seen, untended }) => {
        Object.assign(m.msrooms[Number(room.slice('room:'.length))], { seen: seen ? 1 : 0, untended: untended ? 1 : 0 });
    })),
    finalRestingPlaces: custom(() => [], (m, wire) => {
        if (wire.length) throw new RangeError('livesnap: an overview with graves is not read yet');
    }),
    knownBranch: custom((m) => (m.br ? `branch:${m.br.id}` : null), (m, wire) => {
        let br = svb.branches;
        while (br && wire !== null && `branch:${br.id}` !== wire) br = br.next;
        m.br = wire === null ? null : br;
    }),
};

// ---- 11.3 MonsterVitality: svm.mvitals[] ----
const G_GENOD = 0x02;
const G_EXTINCT = 0x01;
const MV_KNOWS_EGG = 0x08;
const flagBit = (bit) => custom((mv) => !!(mv.mvflags & bit), (mv, wire) => { mv.mvflags = wire ? mv.mvflags | bit : mv.mvflags & ~bit; });
export const MONSTER_VITALITY = {
    born: 'born', died: 'died', genocided: flagBit(G_GENOD), extinct: flagBit(G_EXTINCT),
    seenClose: bool('seen_close'), photographed: bool('photographed'),
};
export const knowsEgg = (mv) => !!(mv.mvflags & MV_KNOWS_EGG);
export const EGG_BIT = MV_KNOWS_EGG;

// ---- 11.3 ArtifactState: artifact.c's artiexist[] ----
export const ARTIFACT_STATE = {
    exists: bool('exists'), found: bool('found'), gift: bool('gift'), wish: bool('wish'), named: bool('named'),
    viaDip: bool('viadip'), levelDefined: bool('lvldef'), bones: bool('bones'), randomlyGenerated: bool('rndm'),
};

// ---- 11.3 QuestState: svq.quest_status (struct q_score) ----
const GENDERS = { male: 0, female: 1, neuter: 2 };
export const QUEST = {
    firstHomeReached: bool('first_start'), metLeader: bool('met_leader'), readinessRejections: 'not_ready',
    leaderAngry: bool('pissed_off'), questAssigned: bool('got_quest'), leaderKilled: bool('killed_leader'),
    firstLocateReached: bool('first_locate'), metIntermediary: bool('met_intermed'), finalQuestAssigned: bool('got_final'),
    goalVisits: 'made_goal', metNemesis: bool('met_nemesis'), nemesisKilled: bool('killed_nemesis'),
    fightingNemesis: bool('in_battle'), cheatingDetected: bool('cheater'), touchedArtifact: bool('touched_artifact'),
    offeredArtifact: bool('offered_artifact'), receivedThanks: bool('got_thanks'),
    leaderGender: named(GENDERS, 'ldrgend'), nemesisGender: named(GENDERS, 'nemgend'), deityGender: named(GENDERS, 'godgend'),
    leaderDead: bool('leader_is_dead'),
    leader: custom((q) => (q.leader_m_id ? `monster:${q.leader_m_id}` : null),
        (q, wire) => { q.leader_m_id = wire === null ? 0 : Number(wire.slice('monster:'.length)); }),
};

// ---- 11.3 killers: svk.killer and its next chain ----
const KILLER_FORMATS = { 'killed by an': 0, 'killed by': 1, 'no prefix': 2 };
export const DELAYED_KILLER = {
    property: key('property', 'id'),
    format: named(KILLER_FORMATS, 'format'),
    name: text('name'),
};
export const IMMEDIATE_KILLER = { format: named(KILLER_FORMATS, 'format'), name: text('name') };

// ---- 11.4 ObjectDefinitionOverlay: the mutable part of objects[] ----
// oc_dir by class (FIELDS.md 11.4): wands and spellbooks NODIR 1, IMMEDIATE 2, RAY 3; weapons,
// weapon tools, balls and chains a PIERCE 1 | SLASH 2 | WHACK 4 mask; other classes none
const ZAP_DIRECTIONS = ['not applicable', 'non-directional', 'immediate', 'ray'];
const STRIKES = ['none', 'piercing', 'slashing', 'piercing and slashing', 'whacking', 'piercing and whacking',
    'slashing and whacking', 'piercing, slashing, and whacking'];
const DIRECTIONS_BY_CLASS = { wand: ZAP_DIRECTIONS, spellbook: ZAP_DIRECTIONS, weapon: STRIKES, 'iron ball': STRIKES, chain: STRIKES };
/** The direction vocabulary of object type `oc`: weapon tools (a tool with a skill) strike. */
const directionsOf = (oc) => {
    const objectClass = enumeration('objectClass').keyOf(oc.oc_class);
    if (objectClass === 'tool' && oc.oc_subtyp !== 0) return STRIKES;
    return DIRECTIONS_BY_CLASS[objectClass] ?? ['none'];
};

/** The key of objects[] slot `index`: a type, or an appearance-only slot. */
export const slotKey = (index) => (enumeration('object').byValue.has(index) ? enumeration('object').keyOf(index) : enumeration('objectAppearance').keyOf(index));
const slotIndex = (wireKey) => (enumeration('object').byKey.has(wireKey) ? enumeration('object').valueOf(wireKey) : enumeration('objectAppearance').valueOf(wireKey));

export const APPEARANCE_DEFINITION = {
    // the text of the description slot, which descriptionSource gives
    unidentifiedDescription: custom((oc) => {
        const descr = obj_descr[oc.oc_descr_idx].oc_descr;
        return descr ? cstrToText(descr) : null;
    }, () => {}),
    color: key('color', 'oc_color'),
    material: key('material', 'oc_material'),
    tough: bool('oc_tough'),
    descriptionSource: custom((oc) => (oc.oc_descr_idx === oc.__idx ? null : slotKey(oc.oc_descr_idx)),
        (oc, wire) => { oc.oc_descr_idx = wire === null ? oc.__idx : slotIndex(wire); }),
};
export const OBJECT_DEFINITION = {
    ...APPEARANCE_DEFINITION,
    generationProbability: 'oc_prob',
    directionBehavior: custom((oc) => directionsOf(oc)[oc.oc_dir], (oc, wire) => { oc.oc_dir = directionsOf(oc).indexOf(wire); }),
};

