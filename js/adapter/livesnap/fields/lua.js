// js/adapter/livesnap/fields/lua.js: the facts the record takes from NetHack's Lua states
// (phase2/state/FIELDS.md 11.1 themedRoomsAlignmentOrder, 11.5 ScriptState), read and written
// through the engine's Lua API (js/nh/luabridge.js). Reading draws no RNG and leaves each
// state's stack as it was.
import { $C, cstrToText } from '../../../crt/index.js';
import { gl } from '../../../nh/decl.js';
import * as lua from '../../../nh/luabridge.js';

// nhlib.lua's alignment names, in the shuffled global `align`
const ALIGNMENTS = { law: 'lawful', neutral: 'neutral', chaos: 'chaotic' };
const ALIGN_NAMES = Object.fromEntries(Object.entries(ALIGNMENTS).map(([name, key]) => [key, name]));

/** The themed-room alignment order of dungeon `dnum`: null while its script is not loaded. */
export async function themedRoomsOrder(dnum) {
    const L = gl.luathemes[dnum];
    if (!L) return null;
    const top = await lua.lua_gettop(L);
    await lua.lua_getglobal(L, $C`align`);
    const order = [];
    for (let i = 1; i <= 3; i++) {
        await lua.lua_pushinteger(L, i);
        await lua.lua_gettable(L, -2);
        order.push(ALIGNMENTS[cstrToText(await lua.lua_tolstring(L, -1, null))]);
        await lua.lua_settop(L, -2);
    }
    await lua.lua_settop(L, top);
    return order;
}

/** Sets the loaded themed-room script of dungeon `dnum` to alignment order `order`. */
export async function setThemedRoomsOrder(dnum, order) {
    const L = gl.luathemes[dnum];
    const top = await lua.lua_gettop(L);
    await lua.lua_getglobal(L, $C`align`);
    for (let i = 1; i <= 3; i++) {
        await lua.lua_pushinteger(L, i);
        await lua.lua_pushstring(L, $C([ALIGN_NAMES[order[i - 1]]]));
        await lua.lua_settable(L, -3);
    }
    await lua.lua_settop(L, top);
}
