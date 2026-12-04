#!/usr/bin/env node
// tools/undo/statediff.mjs: where an undo's state differs from the same boundary played directly.
// Plays a fuzz recipe's first segment to key b2, sends the undo keys, and dumps the engine
// state there (every value reachable from the module state, by path, and the level's
// monsters and objects); then plays the same game directly to key t and dumps it again;
// prints the differences.
// Usage: node tools/undo/statediff.mjs KIND SEED B2 T UNDOKEYS(JSON)
import { gen } from '../fuzz/gen.mjs';
import { createSession } from '../../phase2-adapter.mjs';
import { staticsList } from '../../js/crt/statics.js';
import { $G } from '../../js/nh/globals.js';
import { Ptr, FieldRef, ElemPtr } from '../../js/crt/mem.js';
import * as $T from '../../js/nh/types.js';
import { svl, gi } from '../../js/nh/decl.js';

const [kind, seed, b2, t, undo] = process.argv.slice(2);
const seg = gen(kind, Number(seed)).segments[0];
const keys = [...seg.moves.replace(/\r/g, '\n')];
const config = { seed: seg.seed, datetime: seg.datetime, nethackrc: seg.nethackrc, tzOffset: 0 };
const STOP = new Set(['obj', 'monst', 'trap', 'engr', 'rm'].map((n) => $T[n]));

/** path -> primitive, for everything reachable from the module state (game records: their ids only). */
function dump() {
    const out = new Map(), seen = new Map();
    const go = (v, path, depth) => {
        if (v === null || typeof v !== 'object') { out.set(path, typeof v === 'function' ? `fn:${v.name}` : v); return; }
        if (v instanceof Ptr) { go(v.buf, path + '@', depth); out.set(path + '.off', v.off); return; }
        if (v instanceof FieldRef) { out.set(path, `&.${v.key}`); return; }
        if (v instanceof ElemPtr) { out.set(path, `elem ${v.__idx}`); return; }
        if (STOP.has(v.constructor)) { out.set(path, `${v.constructor.name} ${v.o_id ?? v.m_id ?? ''}`); return; }
        if (seen.has(v)) { out.set(path, `= ${seen.get(v)}`); return; }
        seen.set(v, path);
        if (depth > 12) return;
        if (ArrayBuffer.isView(v)) { if (v.length < 100000) out.set(path, Array.from(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)).join(',')); return; }
        for (const k of Object.keys(v)) if (!k.startsWith('__')) go(v[k], `${path}.${k}`, depth + 1);
    };
    for (const { module, get } of staticsList) { const g = get(); for (const k of Object.keys(g)) if (!(module === 'decl' && /^sv[a-z]$/.test(k)) || true) go(g[k], `${module}.${k}`, 0); }
    go($G, '$G', 0);
    // the game's records by id: monsters on the level, the hero's inventory, the floor objects
    const rec = (r, path) => { for (const k of Object.keys(r)) { const x = r[k]; if (x === null || typeof x !== 'object') out.set(`${path}.${k}`, x); else if (STOP.has(x.constructor)) out.set(`${path}.${k}`, `${x.constructor.name} ${x.o_id ?? x.m_id ?? ''}`); } };
    for (let m = svl.level.monlist; m; m = m.nmon) rec(m, `mon${m.m_id}`);
    for (let o = gi.invent; o; o = o.nobj) rec(o, `inv${o.o_id}`);
    for (let o = svl.level.objlist; o; o = o.nobj) rec(o, `floor${o.o_id}`);
    return out;
}
let { session } = await createSession(config);
for (let i = 0; i < Number(b2); i++) await session.step(keys[i]);
for (const k of JSON.parse(undo)) await session.step(k);
const A = dump();
await session.close();
({ session } = await createSession(config));
for (let i = 0; i < Number(t); i++) await session.step(keys[i]);
const B = dump();
await session.close();

let n = 0;
for (const [p, v] of A) if (!B.has(p) || B.get(p) !== v) { if (n++ < 40) console.log('U', p, String(v).slice(0, 100), '| D', String(B.get(p)).slice(0, 100)); }
for (const [p, v] of B) if (!A.has(p)) { if (n++ < 60) console.log('only D', p, String(v).slice(0, 100)); }
console.log(`${n} differing paths`);
