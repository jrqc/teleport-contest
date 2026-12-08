// js/phase2/livesnap/fields/ids.js: identities on the wire (phase2/state/FIELDS.md section 0,
// "Canonical identifiers"; 3.1): levels by ledger number, rooms by index, and the records of
// monsters and objects by their m_id and o_id, referred to with $ref.
import { gi } from '../../../nh/decl.js';
import { ledger_no, ledger_to_dlev, ledger_to_dnum } from '../../../nh/dungeon.js';
import { get, set } from '../records.js';
import { custom } from './convert.js';

/** 'level:<ledger>' of a d_level. */
export const levelIdOf = (level) => `level:${ledger_no(level)}`;
/** The ledger number of a level id. */
export const ledgerOf = (id) => Number(id.slice('level:'.length));

/** Sets d_level `level` to the level of id `id`. */
export async function setLevel(level, id) {
    const ledger = ledgerOf(id);
    level.dnum = await ledger_to_dnum(ledger);
    level.dlevel = await ledger_to_dlev(ledger);
}

/** level-id: a d_level. */
export const levelId = (path) => custom(
    (engine) => levelIdOf(get(engine, path)),
    (engine, id) => setLevel(get(engine, path), id));

/** A nullable level-id: a d_level whose dlevel 0 means none. */
export const levelIdOrNull = (path) => custom(
    (engine) => (get(engine, path).dlevel === 0 ? null : levelIdOf(get(engine, path))),
    async (engine, id) => {
        const level = get(engine, path);
        if (id === null) { level.dnum = 0; level.dlevel = 0; } else await setLevel(level, id);
    });

// A room's C number is its index plus ROOMOFFSET in the hero's room strings (include/rm.h).
const ROOMOFFSET = 3;
/** 'room:<n>' for room index n. */
export const roomId = (index) => `room:${index}`;
export const roomIndex = (id) => Number(id.slice('room:'.length));

/** room-id: a room's C number (its index plus ROOMOFFSET, as levl[][].roomno has it). */
export const roomNumber = (path) => custom(
    (engine) => roomId(get(engine, path) - ROOMOFFSET),
    (engine, id) => set(engine, path, roomIndex(id) + ROOMOFFSET));

/** An array of room ids: a C string of room numbers (u.urooms and its kind). */
export const roomList = (path) => custom(
    (engine) => {
        const rooms = get(engine, path);
        const end = rooms.indexOf(0);
        return Array.from(rooms.subarray(0, end < 0 ? rooms.length : end), (n) => roomId(n - ROOMOFFSET));
    },
    (engine, ids) => {
        const rooms = get(engine, path);
        rooms.fill(0);
        ids.forEach((id, i) => { rooms[i] = roomIndex(id) + ROOMOFFSET; });
    });

/** A nullable reference to a monster or object: the pointer at `path` of `root` (default: the record's engine object). */
export const ref = (path, root = null) => custom(
    (engine, cx) => cx.ref(get(root ?? engine, path)),
    (engine, wire, cx) => set(root ?? engine, path, cx.resolve(wire)));

/** The ids of an object chain (linked by nobj) that starts at the pointer `path` of `root`. */
export function chainIds(first, cx) {
    const ids = [];
    for (let object = first; object; object = object.nobj) ids.push(cx.idOf(object));
    return ids;
}

/** The hero's inventory: the ids of the gi.invent chain, in chain order. */
export const refList = (path) => custom(
    (engine, cx) => chainIds(gi[path], cx),
    (engine, ids, cx) => { gi[path] = cx.chain(ids); });
