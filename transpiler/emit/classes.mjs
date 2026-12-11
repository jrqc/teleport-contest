// classes.mjs: record types -> JS classes (method/design.md 3.2).
// Each struct becomes a class whose constructor zero-initializes every field
// (C static zero-init and calloc/memset 0 both map to `new T()`), with
// $copyFrom (C struct assignment: deep for embedded records and arrays,
// shallow for pointers) and $clone. A union (object union, D1) keeps one
// value slot `$v`, with a getter/setter per member name.
import { field } from './names.mjs';

/** JS expression for the zero value of type t. */
export function zeroOf(t, cls) {
    switch (t.k) {
    case 'int': case 'float': return '0';
    case 'ptr': case 'fn': case 'builtinfn': return 'null';
    case 'rec': return `new $T.${cls(t.key)}()`;
    case 'arr': return arrayInit(t, cls);
    case 'opaque': return '0';
    default: throw new Error(`zeroOf: ${t.k}`);
    }
}

/** Typed array constructor name for a scalar element type, or null. */
export function typedArrayOf(t) {
    if (t.k === 'int') {
        if (t.size === 1) return t.signed ? 'Int8Array' : 'Uint8Array';
        if (t.size === 2) return t.signed ? 'Int16Array' : 'Uint16Array';
        if (t.size === 4) return t.signed ? 'Int32Array' : 'Uint32Array';
        return null;   // 64-bit: Number|BigInt values, plain Array
    }
    if (t.k === 'float') return t.size === 4 ? 'Float32Array' : 'Float64Array';
    return null;
}

export function arrayInit(t, cls) {
    const n = t.n || 0;
    const e = t.of;
    const ta = typedArrayOf(e);
    if (ta) return `new ${ta}(${n})`;
    switch (e.k) {
    case 'int': return `$c.zeros(${n})`;
    case 'ptr': case 'fn': return `$c.nulls(${n})`;
    case 'rec': return `$c.recArray($T.${cls(e.key)}, ${n})`;
    case 'arr': {
        // a multidimensional scalar array: rows are views of one flat typed array (contiguous, as in C)
        const dims = [n];
        let x = e;
        while (x.k === 'arr') { dims.push(x.n || 0); x = x.of; }
        const xa = typedArrayOf(x);
        if (xa) return `$c.matrix(${xa}, [${dims.join(', ')}])`;
        return `$c.arrayOf(${n}, () => ${arrayInit(e, cls)})`;
    }
    default: throw new Error(`arrayInit: ${e.k}`);
    }
}

/** Statements copying value `s` into `d` for type t (d and s are JS expressions). */
function copyStmts(d, s, t, cls, ind, depth = 0) {
    switch (t.k) {
    case 'rec': return [`${ind}${d}.$copyFrom(${s});`];
    case 'arr': {
        if (typedArrayOf(t.of)) return [`${ind}${d}.set(${s});`];
        const i = `i${depth}`;
        if (t.of.k === 'rec' || t.of.k === 'arr') {
            return [`${ind}for (let ${i} = 0; ${i} < ${t.n || 0}; ${i}++) {`,
                ...copyStmts(`${d}[${i}]`, `${s}[${i}]`, t.of, cls, ind + '    ', depth + 1), `${ind}}`];
        }
        return [`${ind}for (let ${i} = 0; ${i} < ${t.n || 0}; ${i}++) ${d}[${i}] = ${s}[${i}];`];
    }
    default: return [`${ind}${d} = ${s};`];
    }
}

/** Serializer kind of type t (js/crt/serial.js), as JS source. */
function kindSrc(scope, t, cls) {
    t = scope.resolve(t);
    switch (t.k) {
    case 'int': return `'${t.signed ? 'i' : 'u'}${t.size * 8}'`;
    case 'float': return t.size === 4 ? "'f32'" : "'f64'";
    case 'ptr': case 'fn': case 'builtinfn': return "'ptr'";
    case 'rec': return `{ rec: $T.${cls(t.key)} }`;
    case 'arr': return `{ arr: ${kindSrc(scope, t.of, cls)}, n: ${t.n || 0}, es: ${scope.sizeof(t.of)} }`;
    default: return `{ raw: ${scope.sizeof(t)} }`;
    }
}
/** static $fields(): the record's C layout for save files (serial.js). */
function fieldsSrc(scope, L, cls) {
    const items = [];
    for (const f of L.fields) {
        if (!f.js) continue;
        if (f.bits !== null) {
            const ft = scope.resolve(f.type);
            items.push(`[${JSON.stringify(field(f.js))}, ${f.offset}, { bits: ${f.bits}, unit: ${scope.sizeof(ft)}, bo: ${f.bitOffset}, signed: ${!!ft.signed} }]`);
        } else items.push(`[${JSON.stringify(field(f.js))}, ${f.offset}, ${kindSrc(scope, f.type, cls)}]`);
    }
    return `    static $fields() { return [${items.join(', ')}]; }   // C layout, for save files (serial.js)`;
}

/**
 * The undo captures' column functions (js/crt/snapshot.js; annotations undoColumns), as source
 * lines: a record's fields as columns o, o + 1 ... of a flat list, each embedded record followed
 * by its own fields, in constructor order. Plain functions that name each field, so V8 reads
 * every field at a fixed place; the runtime's check mode compares them with its own reading.
 */
function columnsSrc(scope, key) {
    const values = [];
    const addFields = (recordKey, path) => {
        for (const f of scope.recordLayout(recordKey).fields) {
            if (!f.js) continue;
            const value = `${path}.${field(f.js)}`;
            values.push(value);
            const t = scope.resolve(f.type);
            if (f.bits !== null || t.k !== 'rec') continue;
            if (scope.record(t.key).union) throw new Error(`annotations undoColumns: struct ${key} embeds union ${t.key}, which has no fixed fields`);
            addFields(t.key, value);
        }
    };
    addFields(key, 'r');
    const column = (i) => (i ? `d[o + ${i}]` : 'd[o]');
    return [
        '    // undo captures (js/crt/snapshot.js, annotations undoColumns): the fields as columns of a flat',
        '    // list from index o, each embedded record followed by its own fields',
        '    static $columns(r, d, o) {',
        ...values.map((value, i) => `        ${column(i)} = ${value};`),
        '    }',
        '    static $sameColumns(r, d, o) {',
        `        return ${values.map((value, i) => `${value} === ${column(i)}`).join('\n            && ')};`,
        '    }',
    ];
}

/**
 * Source of the class for record `key`.
 * @param scope ctypes Scope; @param cls key -> class name
 * @param columns whether to add the undo captures' column functions (columnsSrc)
 */
export function classSource(scope, key, cls, origin, tail = false, cell = false, columns = false) {
    const r = scope.record(key);
    const L = scope.recordLayout(key);
    const name = cls(key);
    const out = [];
    out.push(`// ${r.union ? 'union' : 'struct'} ${key.startsWith('@') ? '(anonymous)' : key}${origin ? ` (${origin})` : ''}`);
    out.push(`export class ${name} {`);
    out.push(`    static $size = ${L.size};   // sizeof: lets the runtime turn byte counts into element counts`);
    out.push(fieldsSrc(scope, L, cls));
    if (r.union) out.push('    static $union = true;');
    if (r.union && cell) {
        // a union cell (design 3.4.2): C's bytes; member accessors come from $fields (js/crt/ucell.js)
        out.push('    static $cell = true;   // punning possible (transpiler/out/union-pun.md): kept as bytes');
        out.push('    constructor() { $c.cellInit(this); }');
        out.push('    $copyFrom(s) { return $c.cellCopy(this, s); }');
        out.push(`    $clone() { return new ${name}().$copyFrom(this); }`);
        out.push('}');
        return out.join('\n');
    }
    if (tail) out.push('    static $tail = true;   // allocated with a trailing byte area (annotations types[].tail)');
    if (r.union) {
        // one value slot $v; $k is the member last stored or used as an embedded aggregate.
        // Copying copies an embedded record/array member deeply and anything else (scalars,
        // pointers) as the value it is.
        const first = L.fields.find((f) => f.js);
        out.push(`    constructor() { this.$v = ${first ? zeroOf(first.type, cls) : '0'}; this.$k = ${first ? `'${field(first.js)}'` : 'null'}; }`);
        const agg = [];
        for (const f of L.fields) {
            if (!f.js) continue;
            const fn = field(f.js);
            // $k '$raw': the bytes read from a save file, decoded by the member read (serial.js unraw)
            if (f.type.k === 'rec' || f.type.k === 'arr') {
                agg.push(fn);
                out.push(`    get ${fn}() { if (this.$k === '$raw') return $c.unraw(this, '${fn}'); if (this.$k !== '${fn}') { this.$v = ${zeroOf(f.type, cls)}; this.$k = '${fn}'; } return this.$v; }`);
                out.push(`    set ${fn}(x) { this.$v = x; this.$k = '${fn}'; }`);
            } else {
                out.push(`    get ${fn}() { return this.$k === '$raw' ? $c.unraw(this, '${fn}') : this.$v; }`);
                out.push(`    set ${fn}(x) { this.$v = x; this.$k = '${fn}'; }`);
            }
        }
        out.push('    $copyFrom(s) {');
        out.push('        const v = s.$v;');
        if (agg.length) {
            out.push(`        if (${[...agg, '$raw'].map((a) => `s.$k === '${a}'`).join(' || ')}) this.$v = v.$clone ? v.$clone() : v.slice();`);
            out.push('        else this.$v = v;');
        } else out.push("        this.$v = s.$k === '$raw' ? v.slice() : v;");
        out.push('        this.$k = s.$k;');
        out.push('        return this;');
        out.push('    }');
    } else {
        out.push('    constructor() {');
        // one-dimensional scalar-array fields share one buffer at their C offsets, so a copy past
        // the end of one reaches the next as in C (restore.c get_plname_from_file: 49 bytes into
        // plname[32] of struct instance_globals_saved_p); only with two or more such fields
        const flat = (f) => { const t = scope.resolve(f.type); return f.js && f.bits === null && t.k === 'arr' && t.n && typedArrayOf(scope.resolve(t.of)); };
        const shared = L.fields.filter(flat).length >= 2;
        if (shared) out.push(`        const $m = new ArrayBuffer(${L.size});   // the scalar-array fields' bytes (C layout)`);
        for (const f of L.fields) {
            if (!f.js) continue;
            if (shared && flat(f)) {
                const t = scope.resolve(f.type);
                out.push(`        this.${field(f.js)} = new ${typedArrayOf(scope.resolve(t.of))}($m, ${f.offset}, ${t.n});`);
            } else out.push(`        this.${field(f.js)} = ${zeroOf(f.type, cls)};`);
        }
        out.push('    }');
        out.push('    $copyFrom(s) {');
        for (const f of L.fields) {
            if (!f.js) continue;
            const fn = field(f.js);
            out.push(...copyStmts(`this.${fn}`, `s.${fn}`, f.type, cls, '        '));
        }
        out.push('        return this;');
        out.push('    }');
    }
    out.push(`    $clone() { return new ${name}().$copyFrom(this); }`);
    if (columns) {
        if (r.union) throw new Error(`annotations undoColumns: ${key} is a union, which has no fixed fields`);
        out.push(...columnsSrc(scope, key));
    }
    out.push('}');
    return out.join('\n');
}
