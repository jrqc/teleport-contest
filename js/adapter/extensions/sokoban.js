// js/adapter/extensions/sokoban.js: a module's definition in place of Sokoban (phase2/extensions/
// API.md, "Replacing Sokoban during dungeon setup").
//
// The reference sets up the dungeon exactly as NetHack does from a dat/dungeon.lua whose
// Sokoban dungeon is rewritten from the definition, and runs NetHack's own init_dungeons() on
// it unchanged. So this host does just that: the game's dungeon.lua, for this game only, is
// the native file with that one entry rewritten. The Dungeons of Doom's branch to it stays
// (one level below the Oracle, climbing). Its random draws then follow by themselves: no
// chance roll in debug mode, no level-count roll (no range), one rn2(1) per level placed.
import { dataFile, replaceDataFile } from '../../nhprocess.js';

// the native Sokoban dungeon in dungeon.lua: from its "name" to the end of its table
const NATIVE_SOKOBAN = /\{\n {6}name = "Sokoban",\n {6}base = \d+,[\s\S]*?\n {3}\},\n/;

/** The Sokoban dungeon of dungeon.lua for a definition's levels (the first is the entry level, at the bottom). */
export function sokobanEntry(levels) {
    const n = levels.length;
    const lines = levels.map((level, i) => `         { name = "${level.id}", base = ${n - i} },`);
    return [
        '{',
        '      name = "Sokoban",   -- the internal name stays; definition.displayName is only shown',
        `      base = ${n},`,
        '      alignment = "neutral",',
        '      flags = { "mazelike" },',
        '      entry = -1,',
        '      levels = {',
        ...lines,
        '      }',
        '   },',
        '',
    ].join('\n');
}

/** Makes the current game's dungeon.lua replace Sokoban with `definition`. */
export function replaceSokoban(definition) {
    const native = dataFile('dungeon.lua');
    if (!NATIVE_SOKOBAN.test(native)) throw new Error('dungeon.lua: no Sokoban dungeon to replace');
    replaceDataFile('dungeon.lua', native.replace(NATIVE_SOKOBAN, () => sokobanEntry(definition.levels)));
}
