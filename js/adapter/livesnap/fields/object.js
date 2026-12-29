// js/adapter/livesnap/fields/object.js: the Object record (phase2/state/FIELDS.md section 7) of a
// struct obj. OBJECT holds the fields every object has; STATE holds the direct fields that the
// ruleset's stateKind of its type adds (one arm per kind, section 7.1's table).
import { svl } from '../../../nh/decl.js';
import { OBJ } from '../../../nh/obj.h.js';
import { SADDLE } from '../../../nh/objects.h.js';
import { entriesOf, enumeration } from '../ruleset.js';
import { get, set } from '../records.js';
import { bool, character, custom, int64, keyOrNull, named } from './convert.js';
import { chainIds } from './ids.js';
import { MONSTER } from './monster.js';
import { MIGR } from '../../../nh/dungeon.h.js';
import { ledger_to_dlev, ledger_to_dnum } from '../../../nh/dungeon.js';
import { levelAddress } from './dungeon.js';

const NON_PM = -1;

/**
 * The shopkeeper of the level in the engine whose bill holds `obj`, an object used up unpaid
 * (gb.billobjs): shk.c knows it only by its o_id on that bill (onbill()).
 */
function shopkeeperBilling(obj) {
    for (let mon = svl.level.monlist; mon; mon = mon.nmon) {
        const eshk = mon.isshk ? mon.mextra?.eshk : null;
        if (eshk && eshk.bill.slice(0, eshk.billct).some((bp) => bp.bo_id === obj.o_id)) return mon;
    }
    throw new RangeError(`livesnap: no shopkeeper here bills the used-up object ${obj.o_id}`);
}
const objectType = (obj) => enumeration('object').keyOf(obj.otyp);
const objectEntry = (obj) => enumeration('object').entry(obj.otyp);

// ---- placement: obj->where, and the owner or the place it names ----
const PLACEMENTS = {
    [OBJ.FREE]: () => ({ kind: 'free' }),
    [OBJ.FLOOR]: (obj, cx) => ({ kind: 'floor', level: cx.part }),
    [OBJ.BURIED]: (obj, cx) => ({ kind: 'buried', level: cx.part }),
    [OBJ.CONTAINED]: (obj, cx) => ({ kind: 'contained', container: cx.ref(obj.v.v_ocontainer) }),
    [OBJ.INVENT]: () => ({ kind: 'hero-inventory' }),
    [OBJ.MINVENT]: (obj, cx) => ({ kind: 'monster-inventory', monster: cx.ref(obj.v.v_ocarry) }),
    [OBJ.ONBILL]: (obj, cx) => ({ kind: 'shop-bill', shopkeeper: cx.ref(shopkeeperBilling(obj)) }),
    [OBJ.DELETED]: () => ({ kind: 'deleted' }),
    [OBJ.MIGRATING]: (obj) => migrationOf(obj),
};
const WHERE = { free: OBJ.FREE, floor: OBJ.FLOOR, buried: OBJ.BURIED, contained: OBJ.CONTAINED,
    'hero-inventory': OBJ.INVENT, 'monster-inventory': OBJ.MINVENT, 'shop-bill': OBJ.ONBILL, deleted: OBJ.DELETED,
    migrating: OBJ.MIGRATING };

/**
 * A migrating object (mkobj.c add_to_migration(), dokick.c ship_object()) keeps its migration in
 * members it does not use off the map: ox, oy the destination level (both 0 for none: Orcish
 * Town's stolen booty, given to a matching monster wherever it arrives), omigr_from_* the level
 * it left, owornmask the arrival mode with the MIGR flag bits, and with MIGR_TO_SPECIES corpsenm
 * the monster traits (M2_*) of the monsters it is for (FIELDS.md 7: never a species).
 */
const MIGRATION_FLAGS = MIGR.NOBREAK | MIGR.NOSCATTER | MIGR.TO_SPECIES | MIGR.LEFTOVERS;
function migrationOf(obj) {
    const toSpecies = (obj.owornmask & MIGR.TO_SPECIES) !== 0;
    return {
        kind: 'migrating',
        destination: obj.ox || obj.oy ? levelAddress({ dnum: obj.ox, dlevel: obj.oy }) : null,
        migrationOrigin: levelAddress({ dnum: obj.omigr_from_dnum, dlevel: obj.omigr_from_dlevel }),
        arrival: enumeration('migrationArrival').keyOf(obj.owornmask & ~MIGRATION_FLAGS),
        doNotBreak: (obj.owornmask & MIGR.NOBREAK) !== 0,
        doNotScatter: (obj.owornmask & MIGR.NOSCATTER) !== 0,
        toSpecies,
        leftovers: (obj.owornmask & MIGR.LEFTOVERS) !== 0,
        migrationTraits: toSpecies ? entriesOf('migrationTrait').filter((t) => obj.corpsenm & t.cValue).map((t) => t.key) : [],
    };
}
async function migrationInto(obj, wire) {
    const levelOf = async (address) => [await ledger_to_dnum(address.ledger), await ledger_to_dlev(address.ledger)];
    [obj.ox, obj.oy] = wire.destination ? await levelOf(wire.destination) : [0, 0];
    [obj.omigr_from_dnum, obj.omigr_from_dlevel] = await levelOf(wire.migrationOrigin);
    obj.owornmask = enumeration('migrationArrival').valueOf(wire.arrival) | (wire.doNotBreak ? MIGR.NOBREAK : 0)
        | (wire.doNotScatter ? MIGR.NOSCATTER : 0) | (wire.toSpecies ? MIGR.TO_SPECIES : 0) | (wire.leftovers ? MIGR.LEFTOVERS : 0);
    if (wire.toSpecies) obj.corpsenm = wire.migrationTraits.reduce((mask, trait) => mask | enumeration('migrationTrait').valueOf(trait), 0);
}

const placement = custom(
    (obj, cx) => {
        const of = PLACEMENTS[obj.where];
        if (!of) throw new RangeError(`livesnap: object ${obj.o_id} has placement ${obj.where}, not written yet`);
        return of(obj, cx);
    },
    // the owners' links (containers, monsters, chains) are made by the part's ordering, after every record exists
    async (obj, wire) => {
        obj.where = WHERE[wire.kind];
        if (wire.kind === 'migrating') await migrationInto(obj, wire);
    });

/** Floor and buried objects have a map position; every other placement none (a migrating object's ox, oy are its migration's). */
const ON_MAP = new Set([OBJ.FLOOR, OBJ.BURIED]);
const position = custom(
    (obj) => (ON_MAP.has(obj.where) ? [obj.ox, obj.oy] : null),
    (obj, wire) => { if (obj.where !== OBJ.MIGRATING) [obj.ox, obj.oy] = wire ?? [0, 0]; });

// ---- condition: the C bits whose meaning the type's conditionSemantics gives (7.1) ----
const semantics = (obj) => objectEntry(obj).conditionSemantics;
/** A condition bit that means something only for the types whose semantics `meaning` accepts. */
const conditionBit = (path, meaning) => custom(
    (obj) => meaning(semantics(obj)) && !!get(obj, path),
    (obj, wire) => { if (meaning(semantics(obj))) set(obj, path, wire ? 1 : 0); });

const CONDITION = {
    primaryDamage: 'oeroded',
    secondaryDamage: 'oeroded2',
    damageProof: bool('oerodeproof'),
    rechargeCount: 'recharged',
    onIce: custom((obj) => semantics(obj).recharge === 'on ice' && obj.recharged !== 0, () => {}),
    locked: conditionBit('olocked', (s) => s.broken === 'broken lock'),
    broken: conditionBit('obroken', (s) => s.broken !== 'none'),
    hazardActive: conditionBit('otrapped', (s) => s.hazard !== 'none'),
};

// ---- the name, the attached monster and the overloaded omid (7.1, ObjectExtra) ----
const oextra = (obj) => obj.oextra ?? {};
const givenName = custom(
    (obj, cx) => (oextra(obj).oname ? cx.text(oextra(obj).oname) : null),
    (obj, wire, cx) => cx.nameObject(obj, wire));
const NAME_SOURCES = (obj) => {
    if (!oextra(obj).oname) return 'none';
    if (obj.oartifact) return 'artifact';
    return obj.ghostly ? 'bones' : 'player';
};
const EXTRA = {
    givenName,
    // the copy of a monster a corpse or statue keeps (mkobj.c save_mtraits()), a whole monster record
    attachedMonster: custom((obj, cx) => (oextra(obj).omonst ? cx.toWire(MONSTER, oextra(obj).omonst) : null),
        (obj, wire, cx) => cx.attachMonster(obj, MONSTER, wire)),
    associatedIdentity: custom((obj) => (!obj.globby && oextra(obj).omid ? `monster:${oextra(obj).omid}` : null),
        (obj, wire, cx) => { if (wire !== null) cx.setOmid(obj, Number(wire.slice('monster:'.length))); }),
    billingWeight: custom((obj) => (obj.globby && oextra(obj).omid ? oextra(obj).omid : null),
        (obj, wire, cx) => { if (wire !== null) cx.setOmid(obj, wire); }),
};

/** The fields of every object. */
export const OBJECT = {
    id: custom((obj) => `object:${obj.o_id}`, (obj, wire) => { obj.o_id = Number(wire.slice('object:'.length)); }),
    type: custom(objectType, (obj, wire) => { obj.otyp = enumeration('object').valueOf(wire); }),
    placement,
    position,
    quantity: int64('quan'),
    weight: 'owt',
    inventoryLetter: character('invlet'),
    artifact: keyOrNull('artifact', 'oartifact', 0),
    age: int64('age'),
    wornMask: custom((obj) => String(obj.where === OBJ.MIGRATING ? 0 : obj.owornmask),
        (obj, wire) => { if (obj.where !== OBJ.MIGRATING) obj.owornmask = Number(wire); }),
    propertiesMask: custom(() => '0', () => {}),   // struct obj has none (7.1)
    nutritionRemaining: 'oeaten',
    timersAttached: 'timed',
    condition: CONDITION,
    blessed: bool('blessed'),
    cursed: bool('cursed'),
    knownExact: bool('known'),
    knownDescription: bool('dknown'),
    knownBuc: bool('bknown'),
    knownErosionProof: bool('rknown'),
    knownContents: bool('cknown'),
    knownLock: bool('lknown'),
    knownTrap: bool('tknown'),
    unpaid: bool('unpaid'),
    noCharge: bool('no_charge'),
    lit: bool('lamplit'),
    greased: bool('greased'),
    globby: bool('globby'),
    pickedUpPreviously: bool('pickup_prev'),
    ghostly: bool('ghostly'),
    lossReason: named({ none: 0, other: 1, dropped: 2, stolen: 3, destroyed: 4 }, 'how_lost'),
    nameSource: custom(NAME_SOURCES, () => {}),   // follows from the name, the artifact and ghostly
    contents: custom((obj, cx) => chainIds(obj.cobj, cx), () => {}),   // linked by the part's ordering pass
    extra: EXTRA,
    extensions: custom(objectExtensions, (obj, wire) => {
        const history = wire[SADDLE_HISTORY];
        if (history) obj.corpsenm = Number(history.formerCarrier.slice('monster:'.length));
    }),
};

// A saddle keeps the m_id of the steed it was last on in corpsenm (steed.c), as this extension
const SADDLE_HISTORY = 'org.nethack.saddle-carrier-history';
function objectExtensions(obj) {
    if (obj.otyp === SADDLE && obj.where !== OBJ.MIGRATING && obj.corpsenm !== NON_PM) return { [SADDLE_HISTORY]: { formerCarrier: `monster:${obj.corpsenm}` } };
    return {};
}

// C members whose value no typed field can hold (FIELDS.md 7.1), applied after every other field.
// Not written yet: the export leaves it empty.
const UNMODELED_MEMBERS = ['spe', 'otrapped', 'obroken', 'olocked', 'bypass', 'usecount', 'corpsenm'];
const unmodeledState = custom(() => ({}), (obj, wire) => {
    for (const [member, value] of Object.entries(wire)) {
        if (!UNMODELED_MEMBERS.includes(member)) throw new RangeError(`livesnap: unmodeledState.${member} is not an object member the record may name`);
        obj[member] = value;
    }
});

// ---- the type-conditioned fields: one table per ruleset stateKind ----
// CORPSTAT_RANDOM 0, _FEMALE 1, _MALE 2, _NEUTER 3 (hack.h), in spe's low bits
const CORPSTAT_GENDER = 3;
const CORPSTAT_HISTORIC = 4;
const GENDERS = { unspecified: 0, female: 1, male: 2, neuter: 3 };
const GENDER_OF = Object.fromEntries(Object.entries(GENDERS).map(([k, v]) => [v, k]));
/** The bits `mask` of spe as a field, converted by `toWire` and `fromWire`. */
const speBits = (mask, toWire, fromWire) => custom(
    (obj) => toWire(obj.spe & mask),
    (obj, wire) => { obj.spe = (obj.spe & ~mask) | fromWire(wire); });
const gender = speBits(CORPSTAT_GENDER, (v) => GENDER_OF[v], (k) => GENDERS[k]);
const species = keyOrNull('monster', 'corpsenm', NON_PM);
/** spe as a semantic enumeration with the C values `values`. */
const speNamed = (values) => named(values, 'spe');

// tins: spe 1 spinach; otherwise NON_PM empty, spe 0 a monster's, negative a preparation (eat.c)
const tinContents = custom(
    (obj) => (obj.spe === 1 ? 'spinach' : obj.corpsenm === NON_PM ? 'empty' : 'monster'),
    (obj, wire) => { if (wire === 'spinach') obj.spe = 1; });
const tinPreparation = custom(
    (obj) => (obj.spe < 0 && obj.corpsenm !== NON_PM ? enumeration('tinPreparation').keyOf(-obj.spe - 1) : null),
    (obj, wire) => { if (wire !== null) obj.spe = -enumeration('tinPreparation').valueOf(wire) - 1; });

export const STATE = {
    none: {},
    enchantment: { enchantment: 'spe' },
    charges: { charges: 'spe' },
    corpse: { species, gender },
    statue: { species, gender, historic: speBits(CORPSTAT_HISTORIC, (v) => !!v, (b) => (b ? CORPSTAT_HISTORIC : 0)) },
    figurine: { species, gender },
    egg: {
        species,
        laidByHero: custom((obj) => obj.spe === 1, (obj, wire) => { if (wire) obj.spe = 1; }),
        royalJellyUpgraded: custom((obj) => obj.spe === 2, (obj, wire) => { if (wire) obj.spe = 2; }),
    },
    tin: { tinContents, species, preparation: tinPreparation },
    fruit: { fruit: custom((obj) => `fruit:${obj.spe}`, (obj, wire) => { obj.spe = Number(wire.slice('fruit:'.length)); }) },
    'candy wrapper': { wrapper: custom((obj) => enumeration('candyWrapper').keyOf(obj.spe), (obj, wire) => { obj.spe = enumeration('candyWrapper').valueOf(wire); }) },
    towel: { wetness: 'spe' },
    candelabrum: { attachedCandles: 'spe' },
    'magic lamp': { djinniPresent: bool('spe') },
    'special container': { specialContents: speNamed({ ordinary: 0, "Schrodinger's cat": 1, 'royal coffers': 2 }) },
    leash: { leashedMonster: custom((obj, cx) => (obj.corpsenm ? cx.refById('monsters', `monster:${obj.corpsenm}`) : null),
        (obj, wire, cx) => { obj.corpsenm = wire === null ? 0 : cx.idNumber(wire); }) },
    'potion origin': { fromSink: bool('corpsenm') },
    'spellbook study': { studyCount: 'usecount' },
    novel: { novelIndex: 'corpsenm', studyCount: 'usecount' },
    'scare monster scroll': { pickupState: speNamed({ untouched: 0, 'picked up': 1 }) },
    'mail scroll': { provenance: speNamed({ normal: 0, 'bones or wish': 1, written: 2 }) },
    venom: { createdByHero: bool('spe') },
    'light origin': { transformedFromSpecialLight: custom((obj) => obj.spe === 0, (obj, wire) => { obj.spe = wire ? 0 : 1; }) },
    'stack variant': { stackVariant: 'spe' },
};

/** The table of an object of type `otyp`: OBJECT and its stateKind's fields. */
export const objectTable = (otyp) => ({ ...OBJECT, ...STATE[enumeration('object').entry(otyp).stateKind], unmodeledState });
