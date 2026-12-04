// js/crt/lua.js: JavaScript calling the transpiled Lua, as a level script calls it. Hand-written
// runtime for the extension host's level builder (method/phase2-design.md g, increment 5): a
// module's api.des.map({ x, y, map }) becomes des.map({ x = x, y = y, map = map }) in the Lua
// state of the level being made, so sp_lev reads its arguments, origins and random numbers
// exactly as it reads a level script's.
//
// JavaScript values become Lua values as a script would write them:
//   undefined, null   nil (left out of a table)
//   boolean           boolean
//   number            integer when it has no fraction, else float
//   string            string (its UTF-8 bytes)
//   array             table with keys 1..n
//   object            table with its own enumerable keys
//   function          a Lua function: called with the Lua state, it returns how many results it
//                     pushed (none when it returns nothing)
//   LuaValue          whatever its push function leaves on the stack (a selection)
import { Ptr, cstrToJs, lit, utf8 } from './mem.js';
import { asRec } from './alloc.js';
import { LUA_REGISTRYINDEX } from '../nh/lua.h.js';
import * as T from '../nh/types.js';
import {
    luaL_checklstring, luaL_checkudata, lua_callk, lua_createtable, lua_getfield, lua_getglobal,
    lua_gettop, lua_pushboolean, lua_pushcclosure, lua_pushinteger, lua_pushnil, lua_pushnumber,
    lua_pushstring, lua_rotate, lua_setfield, lua_settable, lua_settop, lua_tointegerx,
} from '../nh/luabridge.js';

/** A string's UTF-8 bytes as a fresh C string. */
function cString(text) {
    const bytes = new Uint8Array(utf8(text).length + 1);
    bytes.set(utf8(text));
    return new Ptr(bytes, 0);
}

/** A Lua value made when it is pushed: push(L) leaves it on top of L's stack. */
export class LuaValue {
    constructor(push) { this.push = push; }
}

// A JavaScript function reaches Lua as one C closure, `callFunction`, whose first upvalue is
// the function's key here. The closure is the same object every time, so the bridge registers
// it once; the keys live while the call that pushed them runs.
const functions = new Map();
let nextKey = 1;
const FIRST_UPVALUE = LUA_REGISTRYINDEX - 1;   // lua_upvalueindex(1)
async function callFunction(L) {
    const f = functions.get(Number(await lua_tointegerx(L, FIRST_UPVALUE, null)));
    return (await f(L)) ?? 0;
}

/** Push `value` onto L's stack; keys of the functions it holds are added to `keys`. */
async function push(L, value, keys) {
    if (value === undefined || value === null) await lua_pushnil(L);
    else if (typeof value === 'boolean') await lua_pushboolean(L, value ? 1 : 0);
    else if (typeof value === 'number') await (Number.isInteger(value) ? lua_pushinteger(L, value) : lua_pushnumber(L, value));
    else if (typeof value === 'string') await lua_pushstring(L, cString(value));
    else if (value instanceof LuaValue) await value.push(L);
    else if (typeof value === 'function') {
        const key = nextKey++;
        functions.set(key, value);
        keys.push(key);
        await lua_pushinteger(L, key);
        await lua_pushcclosure(L, callFunction, 1);
    } else if (Array.isArray(value)) {
        await lua_createtable(L, value.length, 0);
        for (const [i, element] of value.entries()) {
            await lua_pushinteger(L, i + 1);
            await push(L, element, keys);
            await lua_settable(L, -3);
        }
    } else {
        const fields = Object.entries(value).filter(([, v]) => v !== undefined && v !== null);
        await lua_createtable(L, 0, fields.length);
        for (const [name, v] of fields) {
            await push(L, v, keys);
            await lua_setfield(L, -2, lit(name));
        }
    }
}

/**
 * Call the global library function `library.name` (des.map, selection.area) in state L with
 * `args`. Its first result stays on top of the stack when `keep` is true (for a LuaValue's
 * push); otherwise the stack is left as it was, after `read(L, index)` has read the result,
 * whose answer is returned.
 */
export async function callLibrary(L, library, name, args, { keep = false, read = null } = {}) {
    const top = await lua_gettop(L);
    const keys = [];
    try {
        await lua_getglobal(L, lit(library));
        await lua_getfield(L, -1, lit(name));
        for (const arg of args) await push(L, arg, keys);
        await lua_callk(L, args.length, 1, 0, 0);
        if (keep) {
            await lua_rotate(L, -2, 1);   // the result below the library table
            await lua_settop(L, -2);
            return undefined;
        }
        return read ? await read(L, -1) : undefined;
    } finally {
        for (const key of keys) functions.delete(key);
        if (!keep) await lua_settop(L, top);
    }
}

/**
 * Move the value on top of L's stack into L's registry, for as long as L lives; the LuaValue
 * returned pushes it again.
 */
let registryKeys = 0;
export async function keepInRegistry(L) {
    const key = cString(`p2 value ${++registryKeys}`);
    await lua_setfield(L, LUA_REGISTRYINDEX, key);
    return new LuaValue((state) => lua_getfield(state, LUA_REGISTRYINDEX, key));
}

/** Argument `index` of a Lua C function, which must be a string (luaL_checkstring). */
export async function stringArgument(L, index) {
    return cstrToJs(await luaL_checklstring(L, index, null));
}

/** The object of a Lua `obj` userdata at `index` (nhlobj.c l_obj_check), or null. */
export async function objectArgument(L, index) {
    const userdata = asRec(await luaL_checkudata(L, index, lit('obj')), T._lua_obj, 16);
    return userdata ? userdata.obj : null;
}
