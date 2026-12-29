// js/adapter/livesnap/fields/region.js: the Region record (phase2/state/FIELDS.md 9.7) of a struct
// NhRegion (region.c). Every region a 5.0 game keeps is a gas cloud (region.c make_gas_cloud()):
// its callbacks are the gas cloud's, which have no wire form, and its bounding box follows from
// its rectangles. The import makes each with create_region(), as create_gas_cloud() does.
import * as $c from '../../../crt/index.js';
import { Ptr, cstrToText } from '../../../crt/mem.js';
import { alloc, dupstr } from '../../../nh/alloc.js';
import { gr, svm, svn } from '../../../nh/decl.js';
import { clear_hero_inside, clear_heros_fault, hero_inside, heros_fault, set_hero_inside, set_heros_fault } from '../../../nh/region.macros.js';
import { custom, bool, noExtensions } from './convert.js';
import { glyphRecord, recordGlyph } from './glyphs.js';
import { cText } from '../context.js';

/** The level's regions, in table order (gr.regions[0 .. n_regions)). */
export const regionsInOrder = () => Array.from({ length: svn.n_regions }, (_, i) => gr.regions.get(i));

/** A region's id: its place in the table, from 1 (FIELDS.md 8.4). */
export const regionIdOf = (r) => `region:${regionsInOrder().indexOf(r) + 1}`;

/** An inclusive rectangle (struct nhrect). */
export const RECTANGLE = { lowX: 'lx', highX: 'hx', lowY: 'ly', highY: 'hy' };

/** A gas cloud's callbacks: region.c's INSIDE_GAS_CLOUD and EXPIRE_GAS_CLOUD; create_region() leaves the rest NO_CALLBACK. */
const GAS_CLOUD = { inside_f: 0, expire_f: 1 };

// ---- the table's conversions ----
/** The kind, which is always a gas cloud: the import gives the region a gas cloud's callbacks. */
const gasCloud = custom(() => 'gas cloud', (r) => { Object.assign(r, GAS_CLOUD); });

/** The rectangles, in order. The import made them with the region (create_region()). */
const rectangles = custom((r, cx) => Array.from({ length: r.nrects }, (_, i) => cx.toWire(RECTANGLE, $c.radd(r.rects, i))), () => {});

/** What the region is attached to: attach_2_u (the hero), attach_2_m (a monster's m_id) or nothing. */
const attachment = custom(
    (r, cx) => (r.attach_2_u ? { kind: 'hero' } : r.attach_2_m ? { kind: 'monster', monster: cx.refById('monsters', `monster:${r.attach_2_m}`) } : { kind: 'none' }),
    (r, wire, cx) => { r.attach_2_u = wire.kind === 'hero' ? 1 : 0; r.attach_2_m = wire.kind === 'monster' ? cx.idNumber(wire.monster) : 0; });

/** A message (a C string the region owns), or null. */
const message = (path) => custom(
    (r) => (r[path] ? cstrToText(new Ptr(r[path], 0)) : null),
    async (r, wire) => { r[path] = wire === null ? null : await dupstr(new Ptr(cText(wire), 0)); });

/** ttl, the turns left (-1: forever), as the move it expires at; svm.moves is the level's last active move. */
const expirationMove = custom(
    (r) => (r.ttl === -1 ? null : String(svm.moves + r.ttl)),
    (r, wire) => { r.ttl = wire === null ? -1 : Number(wire) - svm.moves; });

/** A player_flags bit, by region.h's test, set and clear macros. */
const playerFlag = (test, setFlag, clearFlag) => custom((r) => !!test(r), (r, wire) => { (wire ? setFlag : clearFlag)(r); });

/** The monster roster's storage, `capacity` m_ids (add_mon_to_reg() grows it by MONST_INC). */
async function allocateRoster(r, capacity) {
    r.max_monst = capacity;
    r.monsters = capacity > 0 ? $c.asArr(await alloc(capacity * 4), Uint32Array) : null;
}

/** The roster's capacity, max_monst; null (a writer that did not say) is the live count, as a C load makes it. */
const monsterRosterCapacity = custom((r) => r.max_monst, async (r, capacity) => { if (capacity !== null) await allocateRoster(r, capacity); });

/** The m_ids of the monsters inside, as plain monster ids, in the roster's order. */
const monstersInside = custom(
    (r) => Array.from({ length: r.n_monst }, (_, i) => `monster:${r.monsters.get(i)}`),
    async (r, ids) => {
        if (r.max_monst < ids.length) await allocateRoster(r, ids.length);
        ids.forEach((id, i) => r.monsters.set(i, Number(id.slice('monster:'.length))));
        r.n_monst = ids.length;
    });

/** The glyph drawn over the cloud's squares, as its map symbol (S_poisoncloud or S_cloud). */
const displaySymbol = custom((r) => glyphRecord(r.glyph).symbol, (r, symbol) => { r.glyph = recordGlyph({ kind: 'terrain', symbol }); });

/** The fields of a region. The roster's capacity comes before the monsters it holds. */
export const REGION = {
    id: custom(regionIdOf, () => {}),   // the slot it is read into (the import's)
    kind: gasCloud,
    rectangles,
    attachment,
    enterMessage: message('enter_msg'),
    leaveMessage: message('leave_msg'),
    expirationMove,
    heroInside: playerFlag(hero_inside, set_hero_inside, clear_hero_inside),
    blamedOnHero: playerFlag(heros_fault, set_heros_fault, clear_heros_fault),
    monsterRosterCapacity,
    monstersInside,
    visible: bool('visible'),
    displaySymbol,
    damage: 'arg.a_int',
    extensions: noExtensions,
};
