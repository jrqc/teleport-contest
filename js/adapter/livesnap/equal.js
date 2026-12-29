// js/adapter/livesnap/equal.js: equality of JSON values, as phase2/extensions/API.md ("What the judge
// compares") and FIELDS.md define it. Plain JavaScript: the adapter runs in browsers too, which have
// no node:util (whose isDeepStrictEqual also tells -0 from 0, where the format does not).

/**
 * Whether JSON values `a` and `b` are equal: an object's members in any order, an array's elements
 * in order, numbers by value (2 and 2.0 are one number, and so are 0 and -0), and a member set to
 * null differs from one that is absent.
 */
export function jsonEqual(a, b) {
    if (a === b) return true;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const members = Object.keys(a);
    if (members.length !== Object.keys(b).length) return false;
    return members.every((member) => Object.hasOwn(b, member) && jsonEqual(a[member], b[member]));
}
