#!/usr/bin/env node
// compile-db.mjs: write transpiler/out/compile_commands.json for every C file
// linked into the reference recorder (transpiler/tree.mjs: by default the tree
// `bash nethack-c/build-recorder.sh` builds).
// Source of truth: the recorder's `make -n` link line (nethack objects) and
// Lua's Makefile (CORE_O + LIB_O, i.e. `make a`). Flags are the recorder's, read
// from the same `make -n` compile lines (the Phase 2 tree adds -I../nhlua/lua/src
// and builds Lua 5.5 without -DLUA_COMPAT_5_3).
import { execFileSync } from 'node:child_process';
import { writeFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, TREE, LUA_REL } from '../tree.mjs';

export { TREE };
const SRC = path.join(TREE, 'src');
const LUA = path.join(TREE, LUA_REL);

/** A `-c` compile line's flags: everything but the compiler, -c, -o <obj> and the source. */
function flagsOf(line) {
    const t = line.trim().split(/\s+/), flags = [];
    for (let i = 1; i < t.length; i++) {
        if (t[i] === '-o') { i++; continue; }
        if (t[i] === '-c' || t[i].endsWith('.c')) continue;
        flags.push(t[i]);
    }
    return flags;
}

/** source (resolved in cwd) -> flags, from `make -n` compile lines; the last line wins. */
function compileLines(out, cwd) {
    const m = new Map();
    for (const l of out.split('\n')) {
        if (!/\s-c\s/.test(l)) continue;
        const src = l.match(/(\S+\.c)\b/);
        if (src) m.set(path.resolve(cwd, src[1]), flagsOf(l));
    }
    return m;
}

function nethackObjects() {
    const out = execFileSync('make', ['-n', '-B', 'nethack', 'SYSCFLAGS=-DLUA_USE_MACOSX'],
        { cwd: SRC, encoding: 'utf8', maxBuffer: 64 << 20 });
    const lines = out.split('\n');
    const i = lines.findIndex((l) => /^\S+\s+-o nethack\b/.test(l));
    if (i < 0) throw new Error('nethack link line not found');
    let link = '';
    for (let j = i; j < lines.length; j++) {
        link += lines[j].replace(/\\$/, ' ');
        if (!lines[j].endsWith('\\')) break;
    }
    const objs = link.split(/\s+/).filter((t) => t.endsWith('.o') || t === 'hacklib.a');
    // map object -> source from the `-c` compile lines
    const srcOf = new Map();
    for (const l of lines) {
        const m = l.match(/\s-c\s/) && l.match(/(\S+\.c)\b/);
        const o = l.match(/-o\s+(\S+\.o)/);
        if (m && o) srcOf.set(path.basename(o[1]), m[1]);
    }
    srcOf.set('hacklib.a', 'hacklib.c');
    const flags = compileLines(out, SRC);
    return objs.map((o) => {
        const s = srcOf.get(path.basename(o));
        if (!s) throw new Error(`no source for ${o}`);
        const file = path.resolve(SRC, s);
        if (!flags.has(file)) throw new Error(`no compile line for ${s}`);
        return { file, flags: flags.get(file) };
    });
}

function luaObjects() {
    const mk = readFileSync(path.join(LUA, 'Makefile'), 'utf8');
    const get = (v) => (mk.match(new RegExp(`^${v}=\\s*(.*)$`, 'm')) || [])[1].trim().split(/\s+/);
    const out = execFileSync('make', ['-n', '-B', 'a', 'CC=clang', 'SYSCFLAGS=-DLUA_USE_MACOSX'],
        { cwd: LUA, encoding: 'utf8', maxBuffer: 64 << 20 });
    const flags = compileLines(out, LUA);
    return [...get('CORE_O'), ...get('LIB_O')].map((o) => {
        const file = path.join(LUA, o.replace(/\.o$/, '.c'));
        if (!flags.has(file)) throw new Error(`no compile line for ${o}`);
        return { file, flags: flags.get(file) };
    });
}

export function compileDb() {
    const db = [];
    for (const { file, flags } of nethackObjects()) {
        db.push({ directory: SRC, file, arguments: ['clang', ...flags, '-c', file], group: 'nethack' });
    }
    for (const { file, flags } of luaObjects()) {
        db.push({ directory: LUA, file, arguments: ['clang', ...flags, '-c', file], group: 'lua' });
    }
    for (const e of db) if (!existsSync(e.file)) throw new Error(`missing ${e.file}`);
    return db;
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const db = compileDb();
    const outPath = path.join(ROOT, 'transpiler/out/compile_commands.json');
    // paths relative to repo root keep the file machine-independent
    const rel = db.map((e) => ({ ...e,
        directory: path.relative(ROOT, e.directory), file: path.relative(ROOT, e.file) }));
    writeFileSync(outPath, JSON.stringify(rel, null, 1) + '\n');
    const n = (g) => db.filter((e) => e.group === g).length;
    console.log(`[ok] ${db.length} translation units (nethack ${n('nethack')}, lua ${n('lua')}) -> ${path.relative(ROOT, outPath)}`);
}
