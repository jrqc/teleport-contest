// js/adapter/extensions/names.js: the names a module gives the branch it replaces and its
// levels (phase2/extensions/API.md, "level.displayName", "definition.displayName", "Branch
// name in game text", "definition.rulesName"). They are only shown: the dungeon keeps its
// internal name "Sokoban" and its levels their ids, so every lookup by name is NetHack's own.
// The C asks for them through include/p2.h (patch 007); without a replacement every name is
// the native one.
import { loaded } from './loaded.js';

/** The definition of the module that replaces Sokoban in this game, or null. */
const replacement = () => loaded.find(({ exports }) => exports.definition)?.exports.definition ?? null;

/** A dungeon's name as shown: the replacement's displayName for Sokoban, else its own. */
export function dungeonName(name) {
    const definition = replacement();
    return definition && name === 'Sokoban' ? definition.displayName : name;
}

/** A special level's name as shown: a replacement level's displayName, else its id. */
export function levelName(id) {
    return replacement()?.levels.find((level) => level.id === id)?.displayName ?? id;
}

/**
 * The special level init_dungeons() finds for a role of dungeon_topology (c-patch 026): a
 * replacement's top level, its last, for Sokoban's end, the role native Sokoban gives soko1
 * (API.md: "the last is the top, which NetHack treats as sokoend_level"), else `name`.
 */
export function topologyLevel(name) {
    const definition = replacement();
    return definition && name === 'soko1' ? definition.levels.at(-1).id : name;
}

/**
 * Sokoban's name inside a sentence of game text ("You entered Quendor."): a leading "The " is
 * lowered, as NetHack lowers dungeon names there, or dropped when the name stands before a
 * noun ("The Foo walls resist your ability.", "completed 2nd Foo level").
 */
export function branchName(beforeNoun) {
    const name = replacement()?.displayName ?? 'Sokoban';
    return name.replace(/^The /, beforeNoun ? '' : 'the ');
}

/**
 * The #chronicle line of Sokoban's prize: NetHack's ("acquired the Sokoban bag of holding"), or for
 * a replacement "acquired the jeweled egg of Quendor".
 */
export function prizeLine(message, objectName) {
    return replacement() ? `acquired the ${objectName} of ${branchName(false)}` : `${message} ${objectName}`;
}

/** The name of the branch's boulder rules in the conduct disclosure, or '' for NetHack's wording. */
export const rulesName = () => replacement()?.rulesName ?? '';
