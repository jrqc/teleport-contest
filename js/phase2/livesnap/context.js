// js/phase2/livesnap/context.js: what a field table's conversions ask while one record is read
// (ExportContext) or written (ImportContext): the ids of monsters and objects, the part that owns
// each (a reference into another part names it, phase2/state/FIELDS.md section 0), and the
// engine record a reference names.
import * as $T from '../../nh/types.js';
import { Ptr, cstrToText } from '../../crt/mem.js';
import { i8 } from '../../crt/int.js';
import { STALE } from '../../crt/serial.js';
import { strcpy } from '../../crt/string.js';
import { new_mgivenname, new_oname } from '../../nh/do_name.js';
import { newedog } from '../../nh/dog.js';
import { newepri } from '../../nh/priest.js';
import { newemin } from '../../nh/minion.js';
import { neweshk } from '../../nh/shknam.js';
import { newegd } from '../../nh/vault.js';
import { newebones } from '../../nh/bones.js';
import { newomid, newomonst } from '../../nh/mkobj.js';
import { cmdq_add_dir, cmdq_add_ec, cmdq_add_int, cmdq_add_key, cmdq_add_userinput, cmdq_clear, extcmdlist } from '../../nh/cmd.js';
import { dupstr } from '../../nh/alloc.js';
import { fromWire, toWire } from './records.js';

/** The record kind and id of a monster or object. */
export function entityOf(entity) {
    if (entity instanceof $T.obj) return { kind: 'objects', id: `object:${entity.o_id}` };
    if (entity instanceof $T.monst) return { kind: 'monsters', id: `monster:${entity.m_id}` };
    throw new TypeError(`livesnap: ${entity?.constructor?.name} is no monster or object`);
}

/**
 * The entities of one export: which part holds each record (FIELDS.md section 0: a reference
 * into another part names that part) and each record's engine entity by '<kind>/<id>'.
 */
export class EntityDirectory {
    constructor() {
        this.owners = new Map();
        this.byId = new Map();
    }

    /** Registers `entity` as a record of part `part`; returns its id. */
    add(entity, part) {
        const { kind, id } = entityOf(entity);
        this.owners.set(entity, part);
        this.byId.set(`${kind}/${id}`, entity);
        return id;
    }
}

export class ExportContext {
    /** directory: the export's EntityDirectory; part: the id of the part being written. */
    constructor(directory, part = 'global') {
        this.directory = directory;
        this.part = part;
    }

    in(part) { return new ExportContext(this.directory, part); }
    idOf(entity) { return entityOf(entity).id; }

    /**
     * A $ref to `entity` (null for none), from the part being written. A pointer a restore read
     * back from a save file (crt/serial.js STALE) is null too: C restores it as a dangling address,
     * so a game that goes on never follows it (the engraving context's stylus, which only the
     * engraving occupation reads, and no occupation is restored).
     */
    ref(entity) {
        if (!entity || entity === STALE) return null;
        const { kind, id } = entityOf(entity);
        return this.refById(kind, id);
    }

    /** A $ref to the record `kind`/`id`, such as a leashed monster named by its m_id. */
    refById(kind, id) {
        const owner = this.directory.owners.get(this.directory.byId.get(`${kind}/${id}`)) ?? this.part;
        return { $ref: `${owner === this.part ? '' : owner}#/entities/${kind}/${id}` };
    }

    /** The text of a C string (a Ptr). */
    text(p) { return cstrToText(p); }

    toWire(table, engine) { return toWire(table, engine, this); }
}

export class ImportContext {
    /** entities: '<kind>/<id>' → the engine record made for it; part: the part being read. */
    constructor(entities, part = 'global') {
        this.entities = entities;
        this.part = part;
    }

    in(part) { return new ImportContext(this.entities, part); }

    /** The engine record a $ref names (null for null). */
    resolve(wire) {
        if (wire === null) return null;
        const [, kind, id] = /#\/entities\/(\w+)\/(.+)$/.exec(wire.$ref);
        return this.find(kind, id);
    }

    find(kind, id) {
        const entity = this.entities.get(`${kind}/${id}`);
        if (!entity) throw new RangeError(`livesnap: no ${kind} record '${id}'`);
        return entity;
    }

    /** The objects of `ids`, linked by nobj in that order; the first (null for none). */
    chain(ids) {
        const objects = ids.map((id) => this.find('objects', id));
        objects.forEach((object, i) => { object.nobj = objects[i + 1] ?? null; });
        return objects[0] ?? null;
    }

    fromWire(table, wire, engine) { return fromWire(table, wire, engine, this); }

    /** The m_id or o_id a $ref names (a reference that need not resolve, such as a leashed monster's). */
    idNumber(wire) { return Number(/:(\d+)$/.exec(wire.$ref)[1]); }

    // ---- the records' extras, allocated as the C code allocates them ----
    /** Gives monster `mon` the name `text` (do_name.c christen_monst()). */
    async nameMonster(mon, text) {
        const bytes = cText(text);
        await new_mgivenname(mon, bytes.length);
        strcpy(mon.mextra.mgivenname, new Ptr(bytes, 0));
    }

    /** Gives object `obj` the name `text` (do_name.c oname()). */
    async nameObject(obj, text) {
        if (text === null) return;
        const bytes = cText(text);
        await new_oname(obj, bytes.length);
        strcpy(obj.oextra.oname, new Ptr(bytes, 0));
    }

    /** The extra record `name` of monster `mon` (newedog() and the like), written by `table`. */
    async attachExtra(mon, name, table, wire) {
        const ALLOCATE = { edog: newedog, epri: newepri, emin: newemin, eshk: neweshk, egd: newegd, ebones: newebones };
        if (!ALLOCATE[name] || !table) throw new RangeError(`livesnap: monster extra '${name}' is not read yet`);
        await ALLOCATE[name](mon);
        await this.fromWire(table, wire, mon.mextra[name]);
    }

    /**
     * The monster `obj` keeps (mkobj.c newomonst()), written by `table`, then left as save_mtraits()
     * leaves its copy: no species pointer (montraits() sets it from mnum) and never detached,
     * although a dead monster's copy (no hit points) reads as a deleted monster.
     */
    async attachMonster(obj, table, wire) {
        if (wire === null) return;
        await newomonst(obj);
        const copy = obj.oextra.omonst;
        await this.fromWire(table, wire, copy);
        copy.data = null;
        copy.mstate &= ~MON_DETACH;
    }

    /** Sets the omid of `obj` (a monster id, or a glob's billing weight). */
    async setOmid(obj, value) {
        await newomid(obj);
        obj.oextra.omid = value;
    }

    /** The name a player gave object type `oc` (do_name.c docall()). */
    async callObjectType(oc, text) {
        oc.oc_uname = text === null ? null : await dupstr(new Ptr(cText(text), 0));
    }

    /** The player's annotation `text` of overview record `mapseen` (dungeon.c's donamelevel()). */
    async annotateLevel(mapseen, text) {
        if (text === null) { mapseen.custom = null; mapseen.custom_lth = 0; return; }
        const bytes = cText(text);
        mapseen.custom = await dupstr(new Ptr(bytes, 0));
        mapseen.custom_lth = bytes.length - 1;
    }

    /** The repeat queue (gc.command_queue[CQ_REPEAT]) of `entries` (FIELDS.md 12.1 repeatCommand). */
    async queueRepeat(entries) {
        const CQ_REPEAT = 1;
        cmdq_clear(CQ_REPEAT);
        const ADD = {
            key: (e) => cmdq_add_key(CQ_REPEAT, i8(e.character.charCodeAt(0))),   // a char, as C passes it
            command: (e) => cmdq_add_ec(CQ_REPEAT, extcmdlist.find((ec) => ec.ef_txt && cstrToText(ec.ef_txt) === e.command).ef_funct),
            direction: (e) => cmdq_add_dir(CQ_REPEAT, e.direction.dx, e.direction.dy, e.direction.dz),
            'user input': () => cmdq_add_userinput(CQ_REPEAT),
            integer: (e) => cmdq_add_int(CQ_REPEAT, e.value),
        };
        for (const entry of entries) await ADD[entry.kind](entry);
    }
}

const MON_DETACH = 0x2;   // monst.h

/** `text` as a C string: its UTF-8 bytes and a NUL. */
export function cText(text) {
    const bytes = new TextEncoder().encode(text);
    const array = new Int8Array(bytes.length + 1);
    array.set(bytes);
    return array;
}
