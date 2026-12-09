// js/phase2/livesnap/schema.js: the defaults of the record format, from its JSON Schema
// (phase2/state/livesnap.schema.json, read at run time as the ruleset is: decision D28).
// phase2/state/FIELDS.md section 1: canonical JSON omits a field equal to its declared default,
// and a reader expands it. expand() is what an import reads, elide() what an export writes, so
// the field tables never repeat a default.
import schema from '../../../phase2/state/livesnap.schema.json' with { type: 'json' };
import { isDeepStrictEqual } from './equal.js';
import { shapeKey } from './ruleset.js';

const DEFS = schema.$defs;

/** The values of the enumerated field `field` of record `name`, in the schema's order. */
export const enumValues = (name, field) => deref(DEFS[name].properties[field]).enum;

/** The schema node `node` stands for, past its $refs. */
function deref(node) {
    while (node.$ref) node = DEFS[node.$ref.slice('#/$defs/'.length)];
    return node;
}

const JSON_TYPES = {
    null: (v) => v === null, boolean: (v) => typeof v === 'boolean', string: (v) => typeof v === 'string',
    integer: (v) => Number.isInteger(v), number: (v) => typeof v === 'number', array: Array.isArray,
    object: (v) => v !== null && typeof v === 'object' && !Array.isArray(v),
};

/**
 * Whether `value` can be an instance of `node`, judged by its type, constants, enums and
 * required members: enough to tell the arms of a union apart (a tagged record's `kind`, an
 * object's `type`).
 */
function fits(node, value) {
    node = deref(node);
    // an added type fits where its like type does
    if (node.const !== undefined) return isDeepStrictEqual(shapeKey(value), node.const);
    if (node.enum) return node.enum.includes(shapeKey(value));
    const arms = node.oneOf ?? node.anyOf;
    if (arms) return arms.some((arm) => fits(arm, value));
    if (node.type && !JSON_TYPES[node.type](value)) return false;
    if (node.type !== 'object' || !node.properties) return true;
    return Object.entries(node.properties).every(([name, member]) => {
        if (!(name in value)) return !(node.required ?? []).includes(name);
        const inner = deref(member);
        return inner.const === undefined && !inner.enum ? true : fits(inner, value[name]);
    });
}

/** The schema node `value` is an instance of: `node` past its $refs and unions. */
function nodeOf(node, value) {
    node = deref(node);
    const arms = node.oneOf ?? node.anyOf;
    if (!arms) return node;
    const arm = arms.find((candidate) => fits(candidate, value));
    return arm ? nodeOf(arm, value) : node;
}

/** Walks `value` by `node`; `member(name, memberNode, value)` decides each record member. */
function walk(node, value, member) {
    node = nodeOf(node, value);
    if (Array.isArray(value)) return node.items ? value.map((item) => walk(node.items, item, member)) : value;
    if (value === null || typeof value !== 'object') return value;
    const out = {};
    for (const [name, inner] of Object.entries(node.properties ?? {})) member(out, name, inner, value);
    const rest = typeof node.additionalProperties === 'object' ? node.additionalProperties : null;
    for (const [name, inner] of Object.entries(value)) {
        if (!(name in (node.properties ?? {}))) out[name] = rest ? walk(rest, inner, member) : inner;
    }
    return out;
}

// A map column (FIELDS.md 8.2) that is absent is the constant column of its x-livesnap-columnDefault.
const CELLS = 80 * 21;

/** `value` (of the record kind `name`, a $defs name) with every omitted default filled in. */
export function expand(name, value) {
    const fill = (out, member, inner, record) => {
        if (member in record) out[member] = walk(inner, record[member], fill);
        else if ('default' in inner) out[member] = structuredClone(inner.default);
        else if ('x-livesnap-columnDefault' in inner) out[member] = new Array(CELLS).fill(inner['x-livesnap-columnDefault']);
    };
    return walk(DEFS[name], value, fill);
}

/** `value` (of the record kind `name`) without the members equal to their defaults: canonical JSON. */
export function elide(name, value) {
    const drop = (out, member, inner, record) => {
        if (!(member in record)) return;
        const written = walk(inner, record[member], drop);
        const column = inner['x-livesnap-columnDefault'];
        if (column !== undefined && Array.isArray(written) && written.every((cell) => isDeepStrictEqual(cell, column))) return;
        if (!('default' in inner) || !isDeepStrictEqual(written, inner.default)) out[member] = written;
    };
    return walk(DEFS[name], value, drop);
}
