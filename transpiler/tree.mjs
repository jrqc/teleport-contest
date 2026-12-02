// tree.mjs: where the transpiler reads the C program it ports (CLAUDE.md A.6).
//
// The default is the patched tree that `bash nethack-c/build-recorder.sh` builds:
// the Phase 2 reference (davidbau/NetHack f08b2abe + nethack-c/patches), the same
// sources, hints and flags the judge's recordings were made with.
// TELEPORT_C_TREE (repo-relative) selects another tree, e.g. Phase 1's
// tools/recorder-env/build/nethack-c/recorder (built by tools/recorder-env/build-reference.sh).
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** The tree, relative to the repository root. */
export const TREE_REL = process.env.TELEPORT_C_TREE || 'nethack-c/recorder';
export const TREE = path.join(ROOT, TREE_REL);
/** Lua's sources, relative to the tree: in the tree itself since the Phase 2
 *  reference (nhlua/lua, Lua 5.5), fetched by the build before (lib/lua-5.4.8). */
export const LUA_REL = ['nhlua/lua/src', 'lib/lua-5.4.8/src']
    .find((d) => existsSync(path.join(TREE, d, 'lua.h'))) || 'nhlua/lua/src';
/** The installed game directory the recorder runs from (its data files). */
export const HACKDIR_SRC = path.join(TREE, 'install/games/lib/nethackdir');
// The Phase 2 code-delta baseline (phase2/FINALISTS.md): the Phase 1 commit every scored
// revision is measured against. js/data modules are anchored to its literals (emit/anchor.mjs).
export const BASELINE = '8e69e35b2b9c4d262c62e4c7070f360c8aeefddc';
