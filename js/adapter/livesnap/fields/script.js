// js/adapter/livesnap/fields/script.js: the tutorial's script state, ScriptState's callbacks and
// transition gates (phase2/state/FIELDS.md 11.5) and TutorialState's hunger warning (11.6).
// In 5.0 the only script callbacks are the tutorial's: nhlib.lua's tutorial_enter() registers two
// and tutorial_leave() removes them (nh.callback()). Lua keeps each set as a table in
// nh_lua_variables, and nhcb_counts[] counts them for the C side (nhlua.c nhl_callback()).
import { toObj } from '../../../crt/bridge.js';
import { Ptr, cstrToText } from '../../../crt/mem.js';
import { gl, nhcb_counts, nhcb_name } from '../../../nh/decl.js';
import { NHLpa } from '../../../nh/global.h.js';
import { NHCB, NHCORE } from '../../../nh/hack.h.js';
import * as lapi from '../../../nh/lapi.js';
import { LUA } from '../../../nh/lua.h.js';
import { lua_getglobal, lua_gettop, lua_pushnil, lua_pushstring, lua_settop } from '../../../nh/luabridge.js';
import { nhl_pcall_handle } from '../../../nh/nhlua.js';
import { cText } from '../context.js';
import { staticValue } from './engine.js';

const cString = (text) => new Ptr(cText(text), 0);

// Lua API functions NetHack does not call, so nh/luabridge.js has no object-world entry for them
const lua_getupvalue = toObj(lapi.lua_getupvalue, ['s', 'o', 'i32', 'i32']);
const lua_rawgeti = toObj(lapi.lua_rawgeti, ['i32', 'o', 'i32', 'i64']);
const lua_rawseti = toObj(lapi.lua_rawseti, ['void', 'o', 'i32', 'i64']);

/** Each callback set of the record: its C callback (an NHCB_ index), its one 5.0 handler, and that handler's Lua function. */
const CALLBACKS = {
    commandBefore: { callback: NHCB.CMD_BEFORE, handler: 'tutorial command filter', luaFunction: 'tutorial_cmd_before' },
    levelEnter: { callback: NHCB.LVL_ENTER, handler: 'tutorial enter', luaFunction: 'tutorial_enter' },
    levelLeave: { callback: NHCB.LVL_LEAVE, handler: 'tutorial leave', luaFunction: 'tutorial_leave' },
    endTurn: { callback: NHCB.END_TURN, handler: 'tutorial turn', luaFunction: 'tutorial_turn' },
};

/** The callback sets: a set holds its handler while it is registered (its count is 1). */
export const callbacks = () => Object.fromEntries(Object.entries(CALLBACKS).map(([field, { callback, handler }]) => [field, nhcb_counts[callback] ? [handler] : []]));

/** Registers the record's handlers as nh.callback() does: the count, then nhcore.lua's nh_callback_set(). */
export async function registerCallbacks(sets) {
    nhcb_counts.fill(0);
    for (const [field, handlers] of Object.entries(sets)) {
        const { callback, handler, luaFunction } = CALLBACKS[field];
        if (handlers.some((h) => h !== handler)) throw new RangeError(`livesnap: '${handlers}' is not a ${field} handler`);
        if (!handlers.length) continue;
        nhcb_counts[callback] = 1;
        await lua_getglobal(gl.luacore, cString('nh_callback_set'));
        await lua_pushstring(gl.luacore, nhcb_name[callback]);
        await lua_pushstring(gl.luacore, cString(luaFunction));
        await nhl_pcall_handle(gl.luacore, 2, 0, cString('livesnap'), NHLpa.panic);
    }
}

/** The one-shot entry and exit hooks (nhlua.c tutorial()): both callable until the hero leaves the tutorial. */
const gates = () => staticValue('nhlua', 'nhcore_call_available');
export const tutorialTransitionAvailable = () => !!gates()[NHCORE.ENTER_TUTORIAL];
export function setTutorialTransitionAvailable(available) {
    gates()[NHCORE.ENTER_TUTORIAL] = gates()[NHCORE.LEAVE_TUTORIAL] = available ? 1 : 0;
}

/**
 * Calls `use(index)` with nhlib.lua's local tutorial_events table (an upvalue of the global
 * tutorial_turn()) at that stack index of the core Lua state, which is left as it was.
 */
async function withTutorialEvents(use) {
    const L = gl.luacore;
    const top = lua_gettop(L);
    try {
        await lua_getglobal(L, cString('tutorial_turn'));
        for (let n = 1, name; (name = lua_getupvalue(L, top + 1, n)); n++) {
            if (cstrToText(name) === 'tutorial_events') return await use(top + 2);
            await lua_settop(L, top + 1);
        }
        throw new Error('livesnap: nhlib.lua has no tutorial_events');
    } finally {
        await lua_settop(L, top);
    }
}

/** Whether the one tutorial event, the hunger warning, has fired: tutorial_turn() then removed it (entry 1). */
export const hungerWarningCompleted = () => withTutorialEvents((events) => lua_rawgeti(gl.luacore, events, 1) === LUA.TNIL);

/** Removes the hunger warning's entry when the record says it has fired. */
export async function setHungerWarningCompleted(completed) {
    if (!completed) return;
    await withTutorialEvents(async (events) => {
        lua_pushnil(gl.luacore);
        await lua_rawseti(gl.luacore, events, 1);
    });
}
