// js/adapter/livesnap/state.js: what a Livesnap session keeps beside the engine: the game's id
// (FIELDS.md 4.2: kept by every copy), its seed and the reserved Lua stream (4.4).
import { isaac64_init } from '../../isaac64.js';

/** A fresh ISAAC64 context seeded as rnd.c's init_isaac64() seeds: the 8 little-endian bytes of `seed`. */
export function freshStream(seed) {
    const bytes = [];
    let value = BigInt.asUintN(64, BigInt(seed));
    for (let i = 0; i < 8; i++, value >>= 8n) bytes.push(Number(value & 0xffn));
    return isaac64_init(bytes);
}
