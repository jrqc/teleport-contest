// tools/livesnap/recipes.mjs: the games the Livesnap tools play, by kind: tools/fuzz/gen.mjs's
// kinds, and three of their own:
//   - 'quendor': the kit's extension game to its ^T arrival in the branch, then gen's play (as
//     tools/undo/fuzz.mjs makes it);
//   - 'quendor-levels': the same, the kit's level menu choice (F, its last level) replaced by
//     B..F by seed, so the games arrive on each of the branch's five levels in turn;
//   - 'entities': a wizard-mode Valkyrie who makes one of each record the kit's two saves hold
//     none of: a trap (a wished-for squeaky board), a light source and its timer (a lit oil lamp),
//     a gas cloud region (a cursed scroll of stinking cloud centered on the up stairs), a long
//     worm (^G), an engraving and an egg; then gen's play. On some seeds the trap is not made
//     (the square cannot hold one) or the cloud kills her; the scripted keys are `scripted`.
import { gen, play, rng } from '../fuzz/gen.mjs';
import { example } from './lib.mjs';

export const RECIPE_KINDS = ['play', 'deep', 'special', 'saves', 'bones', 'meta', 'opts', 'quendor', 'quendor-levels', 'entities'];

function quendor(seed, everyLevel) {
    const kit = example.segments[2];
    let keys = kit.keys.join('');
    if (everyLevel) keys = keys.replace('>F', `>${'BCDEF'[seed % 5]}`);
    const r = rng(seed * 104729 + 3);
    const arrival = keys.slice(0, keys.indexOf('\x14') + 1);
    return { segments: [{ ...kit.config, moves: arrival + play(r, 100 + r.int(300), { meta: 2 }) }], scripted: arrival.length };
}

const ENTITY_KEYS = '   jjjlll'                          // the legacy screens; off the up stairs
    + '\x17squeaky board\r '                           // ^W: a wish (wizard mode makes traps)
    + '\x17oil lamp\r ae'                              // e, lit: a light source and its burn timer
    + '\x17cursed scroll of stinking cloud\r rf  <. '  // f, read: the cloud on the up stairs
    + '\x07long worm\r '                               // ^G: a monster made in wizard mode
    + 'E- x\r '                                        // an engraving in the dust
    + '\x17egg\r ';

function entities(seed) {
    const r = rng(seed * 7919 + 11);
    const name = ['Ada', 'Bram', 'Cora', 'Dov'][seed % 4];
    const nethackrc = [`OPTIONS=name:${name},role:Valkyrie,race:${r.chance(0.5) ? 'human' : 'dwarf'},gender:female,align:lawful`,
        'OPTIONS=suppress_alert:3.4.3', 'OPTIONS=playmode:debug,!tutorial,!autopickup,!tips'].join('\n') + '\n';
    const datetime = `202612${String(1 + (seed % 28)).padStart(2, '0')}${String(r.int(24)).padStart(2, '0')}0000`;
    return { segments: [{ seed, datetime, nethackrc, moves: ENTITY_KEYS + play(r, 100 + r.int(200), { meta: 1 }) }], scripted: ENTITY_KEYS.length };
}

/** The recipe of `kind` and `seed`: { segments: [{seed, datetime, nethackrc, moves, ...}], scripted? }. */
export function recipe(kind, seed) {
    if (kind === 'quendor' || kind === 'quendor-levels') return quendor(seed, kind === 'quendor-levels');
    if (kind === 'entities') return entities(seed);
    return gen(kind, seed);
}
