// js/phase2/livesnap/equal.js: deep equality of JSON values (in place of node:util's, which a
// browser has not).

/** Whether JSON values `a` and `b` are equal: the same arrays in order, the same members. */
export function isDeepStrictEqual(a, b) {
    if (a === b) return true;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    return keys.every((key) => Object.hasOwn(b, key) && isDeepStrictEqual(a[key], b[key]));
}
