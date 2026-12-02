#!/usr/bin/env node
// tools/p2/recipes.mjs: Phase 2 recipes from Phase 1 sessions. A recipe is a session
// file without recorded steps: per segment the launch config the Phase 2 recorder reads
// (scripts/record-session.mjs recordSegment) and the keys.
//
//   seed, datetime, nethackrc, moves   copied
//   tzOffset          New York's offset at that local datetime (300 standard, 240 daylight),
//                     the zone the Phase 1 recipes were written for; the Phase 2 recorder
//                     plays it as a fixed-offset zone (Etc/GMT+5, Etc/GMT+4)
//   configfile_path   /home/rodney/.nethackrc, the judge's default (phase2/README.md). Set
//                     explicitly: without it the recorder writes the file into a temporary
//                     HOME, whose path some screens show
//   unix_username     omitted (no account; WIZARDS=* and EXPLORERS=* in the recorder's sysconf)
//
// Usage: node tools/p2/recipes.mjs OUTDIR SESSION.json...
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const CONFIGFILE = '/home/rodney/.nethackrc';

/** Minutes to add to the New York local time "YYYYMMDDhhmmss" to get UTC. */
export function newYorkOffset(datetime) {
    const [y, mo, d, h, mi, s] = [0, 4, 6, 8, 10, 12].map((i, k) => Number(datetime.slice(i, i + (k ? 2 : 4))));
    const local = Date.UTC(y, mo - 1, d, h, mi, s);
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    for (const off of [300, 240]) {   // the offset whose UTC instant shows this local time in New York
        const p = Object.fromEntries(fmt.formatToParts(new Date(local + off * 60000)).map((x) => [x.type, x.value]));
        if (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) === local) return off;
    }
    return 300;   // a spring-forward gap: not a New York time; standard time
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const [out, ...inputs] = process.argv.slice(2);
    if (!out || !inputs.length) { console.error('usage: node tools/p2/recipes.mjs OUTDIR SESSION.json...'); process.exit(2); }
    mkdirSync(out, { recursive: true });
    for (const f of inputs) {
        const s = JSON.parse(readFileSync(f, 'utf8'));
        const segments = s.segments.map((g) => ({
            seed: g.seed, datetime: g.datetime, tzOffset: newYorkOffset(g.datetime),
            configfile_path: CONFIGFILE, nethackrc: g.nethackrc,
            moves: g.moves ?? (g.steps || []).filter((t) => t.key != null).map((t) => t.key).join(''),
        }));
        const name = path.basename(f).replace(/\.(session|recipe)\.json$/, '');
        writeFileSync(path.join(out, `${name}.recipe.json`), JSON.stringify({ version: 5, segments }, null, 1) + '\n');
    }
    console.log(`${inputs.length} recipes -> ${out}`);
}
