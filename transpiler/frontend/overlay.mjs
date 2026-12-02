// overlay.mjs: what clang reads in place of the recorder's files.
//
// Phase 2 C changes (hook call sites, the undo commands, module types ...) are a patch series,
// transpiler/c-patches/NNN-name.patch, unified diffs against the recorder tree (`patch -p1`
// from nethack-c/recorder/). The recorder tree and its binary are never modified: the series is
// applied to copies of the files it touches, in transpiler/build/c-patched/<hash>/ (named by
// the series and the files it patches, so concurrent transpiles share one copy and never
// rebuild it under each other), and clang reads those through a VFS overlay (-ivfsoverlay),
// as it reads any file the overlay names. Files a patch creates (include/p2.h) exist only there.
//
// NH_CLANG_EXTRA_ARGS (experiments: tools/churn/bench.mjs, tools/p2/undo-probe) may add
// overlays of its own; they are read after the series, so they win.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, copyFileSync, existsSync, renameSync } from 'node:fs';
import path from 'node:path';
import { ROOT, TREE } from '../tree.mjs';

export const SERIES_DIR = path.join(ROOT, 'transpiler/c-patches');
const OUT = path.join(ROOT, 'transpiler/build/c-patched');

/** The series, in order: absolute paths of transpiler/c-patches/*.patch. */
export function series() {
    if (!existsSync(SERIES_DIR)) return [];
    return readdirSync(SERIES_DIR).filter((f) => f.endsWith('.patch')).sort().map((f) => path.join(SERIES_DIR, f));
}

/** Tree-relative paths a patch writes (its "+++ b/<path>" lines). */
export function touched(patchFile) {
    return [...readFileSync(patchFile, 'latin1').matchAll(/^\+\+\+ b\/(\S+)/gm)].map((m) => m[1]);
}

/**
 * Apply the series to copies of the files it touches and write the overlay beside them, in
 * `out`, or by default in transpiler/build/c-patched/<hash> (reused when it exists). Returns
 * { overlay (path, or null with no patches), files: [tree-relative] }. The same series and
 * tree give byte-identical copies.
 */
export function applySeries(patches = series(), out = null) {
    if (!patches.length) return { overlay: null, files: [] };
    const files = [...new Set(patches.flatMap(touched))].sort();
    if (!out) {
        const h = createHash('sha256');
        for (const p of patches) h.update(path.basename(p)).update(readFileSync(p));
        for (const f of files) h.update(f).update(existsSync(path.join(TREE, f)) ? readFileSync(path.join(TREE, f)) : '');
        out = path.join(OUT, h.digest('hex').slice(0, 16));
        if (!existsSync(path.join(out, 'overlay.json'))) {
            const tmp = `${out}.${process.pid}`;
            build(patches, files, tmp, out);
            try { renameSync(tmp, out); } catch { rmSync(tmp, { recursive: true, force: true }); }   // another process won
        }
    } else build(patches, files, out, out);
    return { overlay: path.join(out, 'overlay.json'), files };
}

/** The patched copies in `dir`, with an overlay naming them at `final` (where dir will be). */
function build(patches, files, dir, final) {
    rmSync(dir, { recursive: true, force: true });
    for (const f of files) {
        mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
        if (existsSync(path.join(TREE, f))) copyFileSync(path.join(TREE, f), path.join(dir, f));
    }
    for (const p of patches) {
        try {
            execFileSync('patch', ['-s', '-p1', '--no-backup-if-mismatch', '-i', p], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
        } catch (e) {
            throw new Error(`c-patches: ${path.basename(p)} does not apply: ${String(e.stdout || '') + String(e.stderr || '')}`);
        }
    }
    const roots = files.map((f) => ({ type: 'file', name: path.join(TREE, f), 'external-contents': path.join(final, f) }));
    writeFileSync(path.join(dir, 'overlay.json'), JSON.stringify({ version: 0, 'use-external-names': false, roots }, null, 1) + '\n');
}

let cached = null;
/** clang arguments for every TU: the series' overlay, then NH_CLANG_EXTRA_ARGS. Applied once per process. */
export function overlayArgs() {
    if (!cached) {
        const { overlay } = applySeries();
        cached = [...(overlay ? ['-ivfsoverlay', overlay] : []),
            ...(process.env.NH_CLANG_EXTRA_ARGS ? JSON.parse(process.env.NH_CLANG_EXTRA_ARGS) : [])];
    }
    return cached;
}

let map = null;
/** The file clang reads for absolute path `abs`: its overlay replacement, or itself. */
export function overlaid(abs) {
    if (!map) {
        map = new Map();
        const args = overlayArgs();
        for (let i = 0; i < args.length - 1; i++) {
            if (args[i] !== '-ivfsoverlay') continue;
            const o = JSON.parse(readFileSync(args[i + 1], 'utf8'));
            for (const r of o.roots || []) if (r.type === 'file') map.set(path.resolve(r.name), r['external-contents']);
        }
    }
    return map.get(path.resolve(abs)) || abs;
}
