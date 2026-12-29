// js/adapter/extensions/levels.js: the levels a module builds (phase2/extensions/API.md, "The
// first visit to a level", and section 4, "Level Construction").
//
// NetHack makes a module level as it makes a special level: makemaz() finds the level's id in
// the rewritten dungeon (sokoban.js) and loads the file <id>.lua, which the host serves as the
// one line nh.p2_build("<id>") (patch 008). That call runs the level's build(api) where a level
// script would run. Its api.des.* and api.selection.* calls run NetHack's own des and selection
// functions in the same Lua state with the arguments a script would give them, so sp_lev reads
// the coordinates, origins and random numbers as it reads a script's.
import { LuaValue, callLibrary, keepInRegistry, objectArgument, stringArgument } from '../../crt/lua.js';
import { charArrayText, cstrFromText } from '../../crt/mem.js';
import * as T from '../../nh/types.js';
import * as $c from '../../crt/index.js';
import { gc, gf, gl, gx, gy, svl, svn, u } from '../../nh/decl.js';
import { newsym } from '../../nh/display.js';
import { COLNO, ROWNO } from '../../nh/global.h.js';
import { create_des_coder } from '../../nh/sp_lev.js';
import { Is_special, dunlevs_in_dungeon, find_level } from '../../nh/dungeon.js';
import { replaceDataFile } from '../../nhprocess.js';
import { loaded } from './loaded.js';
import { chain } from './records.js';
import { moduleTypeName } from './types.js';

/** While a builder runs: the Lua state of its level, and the selections not yet made. */
const building = { state: null, selections: [] };

/** Serve each level of `definition` as the file NetHack loads for it. */
export function serveLevelFiles(definition) {
    for (const { id } of definition.levels) replaceDataFile(`${id}.lua`, `nh.p2_build("${id}")\n`);
}

/** The id of the module level the hero is on ("colossal-cave"), or null: api.hero().level, the hooks' `level`. */
export function heroLevelId() {
    const special = Is_special(u.uz);
    const id = special ? charArrayText(special.proto) : null;
    return loaded.some(({ exports }) => exports.definition?.levels.some((level) => level.id === id)) ? id : null;
}

/**
 * The level an operation names (api.transfer, api.monster.transfer): a level id of the
 * branch, or a place "dungeon:<dnum>:<dlevel>" as api.hero().place gives it. A d_level, or a
 * TypeError naming `operation`.
 */
export function namedLevel(operation, name) {
    const level = new T.d_level();
    const place = typeof name === 'string' ? /^dungeon:(\d+):(\d+)$/.exec(name) : null;
    if (place) {
        level.dnum = Number(place[1]), level.dlevel = Number(place[2]);
        if (level.dnum < svn.n_dgns && level.dlevel >= 1 && level.dlevel <= dunlevs_in_dungeon(level)) return level;
    } else if (loaded.some(({ exports }) => exports.definition?.levels.some((candidate) => candidate.id === name))) {
        const special = find_level(cstrFromText(name));
        if (special) return level.$copyFrom(special.dlevel);
    }
    throw new TypeError(`${operation}: no level ${JSON.stringify(name)}`);
}

/** C (nh.p2_build, a Lua C function): run the builder of the level whose id is the argument. */
export async function buildLevel(state) {
    const id = await stringArgument(state, 1);
    for (const { exports, api } of loaded) {
        const level = exports.definition?.levels.find((candidate) => candidate.id === id);
        if (!level) continue;
        building.state = state;
        try {
            await level.build(api);
        } finally {
            building.state = null;
            building.selections.length = 0;
        }
    }
    return 0;
}

/**
 * Run des.<name>(...args) in the level being built. First the selections the builder has
 * asked for are made, in order: a selection takes the map origin current when
 * api.selection.area was called, and only des calls move the origin. Outside build(api), at
 * runtime, see desAtRuntime.
 */
async function des(name, args, read = null) {
    if (!building.state) return desAtRuntime(name, args, read);
    for (const make of building.selections.splice(0)) await make(building.state);
    return callLibrary(building.state, 'des', name, args, { read });
}

/**
 * des.<name>(...args) outside build(api) (API.md section 4, api.des.trap): with map origin
 * (0, 0), window (COLNO, ROWNO) and no room, from a special-level coder made for the call and
 * freed after it. Making the coder resets four level flags (sp_level_coder_init); they are put
 * back, so the live level's flags stay as they were. A trap the call makes or changes is drawn
 * (newsym, no random number). It runs in the game's core Lua state (gl.luacore, which lasts
 * the whole game and has des as every NetHack Lua state has): a new state would load
 * nhlib.lua, whose shuffle draws two random numbers that des.trap itself does not.
 */
async function desAtRuntime(name, args, read) {
    const state = gl.luacore;
    const flags = svl.level.flags.$clone();
    await create_des_coder();
    svl.level.flags.$copyFrom(flags);
    gx.xstart = 0; gy.ystart = 0; gx.xsize = COLNO; gy.ysize = ROWNO;
    const trapsBefore = new Map([...chain(gf.ftrap, 'ntrap')].map((trap) => [trap, trapDrawing(trap)]));
    try {
        for (const make of building.selections.splice(0)) await make(state);
        return await callLibrary(state, 'des', name, args, { read });
    } finally {
        $c.free(gc.coder);
        gc.coder = null;
        for (const trap of chain(gf.ftrap, 'ntrap')) {
            if (trapsBefore.get(trap) !== trapDrawing(trap)) await newsym(trap.tx, trap.ty);
        }
    }
}
/** What of a trap its square shows: its type and whether it is seen. */
const trapDrawing = (trap) => `${trap.ttyp} ${trap.tseen}`;

/**
 * The des functions a module calls as a level script calls them (API.md section 4): NetHack's
 * own, and map_description, which patch 010 adds to des (extensions/descriptions.js).
 */
const NATIVE = ['door', 'engraving', 'exclusion', 'feature', 'ladder', 'level_flags', 'level_init',
    'levregion', 'map', 'map_description', 'non_diggable', 'non_passwall', 'region', 'stair',
    'teleport_region', 'terrain', 'trap'];

/**
 * A des.object or des.monster spec as NetHack reads it: an `id` naming a module type
 * ("quendor:grue") becomes the type's name, which sp_lev looks up as it looks up a native one.
 */
function nativeSpec(spec) {
    const name = typeof spec?.id === 'string' ? moduleTypeName(spec.id) : undefined;
    return name === undefined ? spec : { ...spec, id: name };
}

/** api.des for a module. */
export function desApi() {
    const api = Object.fromEntries(NATIVE.map((name) => [name, (...args) => des(name, args)]));
    api.object = (spec) => des('object', [nativeSpec(spec)], objectArgument);
    api.monster = (spec) => des('monster', [nativeSpec(spec)]);
    return api;
}

/**
 * A selection of the level being built, as an opaque value for des calls. It is made by the
 * next des call (see des) and kept in the Lua state's registry, from which each use pushes it.
 */
function selection(library, name, args) {
    let kept = null;
    building.selections.push(async (state) => {
        await callLibrary(state, library, name, args, { keep: true });
        kept = await keepInRegistry(state);
    });
    return new LuaValue((state) => kept.push(state));
}

/** api.selection for a module. */
export function selectionApi() {
    return { area: (x1, y1, x2, y2) => selection('selection', 'area', [x1, y1, x2, y2]) };
}
