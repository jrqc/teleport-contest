// tools/livesnap/lib.mjs: the kit example's games and records for the Livesnap tools.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const example = JSON.parse(readFileSync(path.join(ROOT, 'phase2/example/session.json'), 'utf8'));
export const kitRecord = (name) => JSON.parse(readFileSync(path.join(ROOT, 'phase2/example', name), 'utf8'));

/**
 * A kit module listing ({id, entry, source}, as session.json names it) with its files, read as
 * phase2/run-example.mjs reads them: every .mjs file and module.json under phase2/<source>.
 */
export function moduleFiles({ id, entry, source }) {
    const files = {};
    const walk = (dir, prefix) => {
        for (const item of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
            const rel = `${prefix}${item.name}`;
            if (item.isDirectory()) walk(path.join(dir, item.name), `${rel}/`);
            else if (item.name.endsWith('.mjs') || rel === 'module.json') files[rel] = readFileSync(path.join(dir, item.name), 'utf8');
        }
    };
    walk(path.join(ROOT, 'phase2', source), '');
    return { id, entry, files };
}

/** A session.json launch config with its modules' files. */
export const withModuleFiles = (config) => (config.jsModules
    ? { ...config, jsModules: config.jsModules.map((m) => (m.files ? m : moduleFiles(m))) } : config);

/** Plays the example's segment `n` (1-based, a launch) to its end; the session, still open. */
export async function playSegment(n) {
    const { createSession } = await import('../../phase2-adapter.mjs');
    const segment = example.segments[n - 1];
    const { session } = await createSession(withModuleFiles(segment.config));
    for (const key of segment.keys) await session.step(key);
    return session;
}

/** The paths where two JSON values differ: [path, ours, theirs]. */
export function differences(ours, theirs, at = '', out = []) {
    if (isDeepStrictEqual(ours, theirs)) return out;
    const objects = (v) => v !== null && typeof v === 'object';
    if (objects(ours) && objects(theirs) && Array.isArray(ours) === Array.isArray(theirs)) {
        for (const k of new Set([...Object.keys(ours), ...Object.keys(theirs)])) differences(ours[k], theirs[k], `${at}/${k}`, out);
    } else out.push([at, ours, theirs]);
    return out;
}

/**
 * The engine state as path -> primitive: everything reachable from the modules' statics and $G
 * (monsters and objects: their ids, then their own fields by id), for the state oracles.
 */
export async function dumpState({ skip = [] } = {}) {
    const { staticsList } = await import('../../js/crt/statics.js');
    const { $G } = await import('../../js/nh/globals.js');
    const { Ptr, FieldRef, ElemPtr } = await import('../../js/crt/mem.js');
    const $T = await import('../../js/nh/types.js');
    const RECORDS = new Set(['obj', 'monst'].map((n) => $T[n]));
    const out = new Map(), seen = new Map(), records = new Set();
    const name = (r) => `${r.constructor.name}:${r.o_id ?? r.m_id}`;
    // `skip`: paths left out, and not walked, so what they reach is named by its other paths
    const go = (v, at, depth) => {
        if (skip.some((re) => re.test(at))) return;
        if (v === null || typeof v !== 'object') { out.set(at, typeof v === 'function' ? `fn:${v.name}` : v); return; }
        if (v.$stale === true) { out.set(at, 'stale save-file pointer'); return; }   // crt/serial.js STALE
        if (v instanceof Ptr) { go(v.buf, `${at}@`, depth); out.set(`${at}.off`, v.off); return; }
        if (v instanceof FieldRef) { out.set(at, `&.${v.key}`); return; }
        if (v instanceof ElemPtr) { out.set(at, `elem ${v.__idx}`); return; }
        if (RECORDS.has(v.constructor)) { out.set(at, name(v)); records.add(v); return; }
        if (seen.has(v)) { out.set(at, `= ${seen.get(v)}`); return; }
        seen.set(v, at);
        if (depth > 14) return;
        if (ArrayBuffer.isView(v)) { if (v.length < 100000) out.set(at, Array.from(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)).join(',')); return; }
        for (const k of Object.keys(v)) if (!k.startsWith('__')) go(v[k], `${at}.${k}`, depth + 1);
    };
    for (const { module, get } of staticsList) { const g = get(); for (const k of Object.keys(g)) go(g[k], `${module}.${k}`, 0); }
    go($G, '$G', 0);
    // every monster and object reached, by id, with what they reach
    for (const r of records) {
        for (const k of Object.keys(r)) if (!k.startsWith('__')) go(r[k], `${name(r)}.${k}`, 1);
    }
    return out;
}

/**
 * Prints the paths where two state dumps differ: the first of each group (paths alike but for
 * their numbers) with the group's size, `limit` groups. The count of paths.
 */
export function stateDifferences(a, b, { limit = 60, ignore = [] } = {}) {
    const skip = (p) => ignore.some((re) => re.test(p));
    const groups = new Map();
    const note = (p, line) => {
        const key = p.replace(/\d+/g, '#');
        if (!groups.has(key)) groups.set(key, { line, count: 0 });
        groups.get(key).count++;
    };
    // a missing key and one holding undefined read alike
    for (const [p, v] of a) if (!skip(p) && b.get(p) !== v) note(p, `A ${p} ${String(v).slice(0, 90)} | B ${String(b.get(p)).slice(0, 90)}`);
    for (const [p, v] of b) if (!skip(p) && !a.has(p) && v !== undefined) note(p, `only B ${p} ${String(v).slice(0, 90)}`);
    let n = 0, shown = 0;
    for (const { line, count } of groups.values()) {
        n += count;
        if (shown++ < limit) console.log(count > 1 ? `${line}   (x${count})` : line);
    }
    return n;
}
