#!/usr/bin/env node
// tools/p2/record.mjs: record Phase 2 sessions as the kit does (phase2/README.md, "Reference
// NetHack C Checkpoint"; how: tools/p2/lib.mjs recordSession). Each recipe segment carries the
// launch config the recorder reads (tzOffset, configfile_path, unix_username; tools/p2/recipes.mjs).
// Recordings run one at a time: they share the recorder's install directory.
//
// Usage: node tools/p2/record.mjs OUTDIR RECIPE.json...
// Writes OUTDIR/<name>.session.json; exit 1 if any recording failed.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { ROOT, hostSetup, recordSession } from './lib.mjs';

const [out, ...recipes] = process.argv.slice(2);
if (!out || !recipes.length) { console.error('usage: node tools/p2/record.mjs OUTDIR RECIPE.json...'); process.exit(2); }
mkdirSync(out, { recursive: true });
const setup = hostSetup(path.join(ROOT, '.cache/p2'));
let failed = 0;
for (const r of recipes) {
    const name = path.basename(r).replace(/\.(recipe|session)\.json$/, '');
    const res = await recordSession(r, path.join(out, `${name}.session.json`), { setup });
    if (!res.ok) { failed++; console.log(`FAIL ${name}: ${res.error}`); }
    else if (res.missing) console.log(`${name}: ${res.missing} keys never read (the same in two recordings: the game ended first)`);
}
console.log(`recorded ${recipes.length - failed}/${recipes.length} -> ${out}`);
process.exit(failed ? 1 : 0);
