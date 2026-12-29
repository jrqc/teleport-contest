// js/adapter/extensions/declarations.js: the checks a module's static exports must pass when it
// is loaded (phase2/extensions/API.md, section 2, "Install-Time Declarations", and "Module
// identity and loading"). A module that fails one is refused, by the rule it breaks.
//
// The content types' own fields (`like` and the overrides) are checked when the types are
// built, after every module's install(api) (extensions/types.js).
import { COLNO, ROWNO } from '../../nh/global.h.js';
import { ModuleRefused } from './modules.js';

const PRINTABLE = /^[ -~]+$/;
const LEVEL_ID = /^[a-z][a-z0-9-]{1,31}$/;
const STATE_KEY = /^[a-z][a-z0-9_]{1,31}$/;
const BUILDER_NAME = /^[A-Za-z0-9_-]{1,31}$/;
const WATER_NAME = /^[a-z][a-z ]{0,29}$/;

const DEFINITION_FIELDS = ['id', 'nativeRole', 'displayName', 'rulesName', 'conducts', 'direction', 'levels'];
const LEVEL_FIELDS = ['id', 'displayName', 'completionState', 'waterNames', 'stashState', 'floatState', 'reflectionState', 'build'];
/** The level's optional keys into api.state, each unique across the definition's levels. */
const LEVEL_STATE_KEYS = ['stashState', 'floatState', 'reflectionState'];

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value, longest) => typeof value === 'string' && value.length <= longest && PRINTABLE.test(value);

/** notices: [{ title, text }]: a title of 1 to 60 printable characters; lines of at most 79. */
function checkNotices(notices, refuse) {
    if (!Array.isArray(notices)) refuse('notices is an array');
    for (const notice of notices) {
        if (!isRecord(notice) || Object.keys(notice).sort().join() !== 'text,title') refuse('a notice is { title, text }');
        if (!isText(notice.title, 60)) refuse('a notice title is 1 to 60 printable characters');
        if (typeof notice.text !== 'string') refuse(`the notice '${notice.title}' has no text`);
        const lines = notice.text.replace(/\n$/, '').split('\n');
        if (lines.some((line) => line.length > 79 || !/^[ -~]*$/.test(line))) {
            refuse(`the notice '${notice.title}' has a line longer than 79 characters or not printable ASCII`);
        }
    }
}

/** levels: { <native special level name>: build }, builders replacing native levels. */
function checkLevels(levels, refuse) {
    if (!isRecord(levels)) refuse('levels is an object of level builders');
    for (const [name, build] of Object.entries(levels)) {
        if (!BUILDER_NAME.test(name)) refuse(`levels: '${name}' is no level name ([A-Za-z0-9_-], 1 to 31)`);
        if (typeof build !== 'function') refuse(`levels: '${name}' is not a function`);
    }
}

/** definition: the branch the module replaces, and its levels (API.md "export const definition"). */
function checkDefinition(definition, listing, nativeLevel, refuse) {
    if (!isRecord(definition)) refuse('definition is an object');
    const extra = Object.keys(definition).filter((field) => !DEFINITION_FIELDS.includes(field));
    if (extra.length) refuse(`definition has a field that is not allowed: ${extra.join(', ')}`);
    const { id, nativeRole, displayName, rulesName, conducts, direction, levels } = definition;
    if (typeof id !== 'string' || !LEVEL_ID.test(id)) refuse('definition.id is a lowercase letter, then 1 to 31 lowercase letters, digits or -');
    if (listing.replaces !== null && nativeRole !== listing.replaces) refuse(`definition.nativeRole '${nativeRole}' differs from module.json's replaces '${listing.replaces}'`);
    if (nativeRole !== 'sokoban') refuse(`this host cannot replace the branch ${JSON.stringify(nativeRole)}`);
    if (!isText(displayName, 40)) refuse('definition.displayName is 1 to 40 printable characters');
    if (rulesName !== undefined && !isText(rulesName, 40)) refuse('definition.rulesName is 1 to 40 printable characters');
    if (direction !== 'up') refuse('a Sokoban replacement climbs: direction is "up"');
    if (!Array.isArray(levels) || levels.length < 1 || levels.length > 5) refuse('a Sokoban replacement has one to five levels');
    const states = [];   // every completionState and conduct state, which are distinct
    for (const level of levels) {
        if (!isRecord(level)) refuse('a definition level is an object');
        const extraLevel = Object.keys(level).filter((field) => !LEVEL_FIELDS.includes(field));
        if (extraLevel.length) refuse(`level ${level.id}: a field that is not allowed: ${extraLevel.join(', ')}`);
        if (typeof level.id !== 'string' || !LEVEL_ID.test(level.id)) refuse(`level id ${JSON.stringify(level.id)} is a lowercase letter, then 1 to 31 lowercase letters, digits or -`);
        if (nativeLevel(level.id)) refuse(`level id '${level.id}' is the name of a native special level`);
        if (level.displayName !== undefined && !isText(level.displayName, 40)) refuse(`level ${level.id}: displayName is 1 to 40 printable characters`);
        if (typeof level.completionState !== 'string' || !STATE_KEY.test(level.completionState)) refuse(`level ${level.id}: completionState is a lowercase letter, then 1 to 31 lowercase letters, digits or _`);
        states.push(level.completionState);
        for (const key of LEVEL_STATE_KEYS) {
            if (level[key] !== undefined && (typeof level[key] !== 'string' || !STATE_KEY.test(level[key]))) refuse(`level ${level.id}: ${key} is a lowercase letter, then 1 to 31 lowercase letters, digits or _`);
        }
        if (level.waterNames !== undefined) {
            if (!Array.isArray(level.waterNames) || !level.waterNames.length) refuse(`level ${level.id}: waterNames is a nonempty list`);
            for (const water of level.waterNames) {
                if (!isRecord(water) || Object.keys(water).some((field) => field !== 'name' && field !== 'area')) refuse(`level ${level.id}: a water name is { name, area? }`);
                if (typeof water.name !== 'string' || !WATER_NAME.test(water.name)) refuse(`level ${level.id}: a water name is 1 to 30 lowercase letters or spaces, starting with a letter`);
                const area = water.area;
                if (area !== undefined && !(Array.isArray(area) && area.length === 4 && area.every(Number.isInteger)
                    && area[0] >= 0 && area[0] <= area[2] && area[2] < COLNO && area[1] >= 0 && area[1] <= area[3] && area[3] < ROWNO)) {
                    refuse(`level ${level.id}: a water area is [x1, y1, x2, y2] on the map, x1 <= x2 and y1 <= y2`);
                }
            }
        }
        if (typeof level.build !== 'function') refuse(`level ${level.id}: build is a function`);
    }
    const ids = levels.map((level) => level.id);
    if (new Set(ids).size !== ids.length) refuse('the level ids are distinct');
    for (const key of LEVEL_STATE_KEYS) {
        const named = levels.map((level) => level[key]).filter((value) => value !== undefined);
        if (new Set(named).size !== named.length) refuse(`each level's ${key} is unique`);
    }
    if (conducts !== undefined) {
        if (!Array.isArray(conducts) || conducts.length > 4) refuse('definition.conducts is a list of at most four');
        for (const conduct of conducts) {
            if (!isRecord(conduct) || Object.keys(conduct).sort().join() !== 'state,text') refuse('a conduct is { state, text }');
            if (typeof conduct.state !== 'string' || !STATE_KEY.test(conduct.state)) refuse('a conduct state is a lowercase letter, then 1 to 31 lowercase letters, digits or _');
            if (!isText(conduct.text, 60)) refuse('a conduct text is 1 to 60 printable characters');
            states.push(conduct.state);
        }
    }
    if (new Set(states).size !== states.length) refuse('the completion states and conduct states are distinct');
}

/** content: { namespace, objects, monsters, artifacts? }, each spec's id in the namespace. */
function checkContent(content, refuse) {
    if (!isRecord(content)) refuse('content is an object');
    const { namespace, objects = [], monsters = [], artifacts = [] } = content;
    if (typeof namespace !== 'string' || !/^[a-z][a-z0-9_-]{0,31}$/.test(namespace)) refuse('content.namespace is a lowercase name');
    for (const [list, specs] of Object.entries({ objects, monsters, artifacts })) {
        if (!Array.isArray(specs)) refuse(`content.${list} is an array`);
        for (const spec of specs) {
            if (!isRecord(spec) || typeof spec.id !== 'string' || !spec.id.startsWith(`${namespace}:`)) refuse(`content.${list}: every id begins '${namespace}:'`);
        }
    }
}

/**
 * Checks the exports of a loaded module (`listing` from module.json); throws ModuleRefused.
 * `nativeLevel(name)` tells whether NetHack has a special level by that name.
 */
export function checkDeclarations(listing, exports, nativeLevel) {
    const refuse = (rule) => { throw new ModuleRefused(`'${listing.id}'`, rule); };
    if (typeof exports.install !== 'function') refuse(`its entry ${listing.entry} exports no install(api)`);
    if (exports.notices !== undefined) checkNotices(exports.notices, refuse);
    if (exports.levels !== undefined) checkLevels(exports.levels, refuse);
    if (exports.content !== undefined) checkContent(exports.content, refuse);
    if (exports.definition !== undefined) checkDefinition(exports.definition, listing, nativeLevel, refuse);
    else if (listing.replaces !== null) refuse(`module.json says it replaces '${listing.replaces}', but it exports no definition`);
}
