// fieldrange.mjs: readability (e). Which 64-bit integer fields (unsigned long / long struct
// members, e.g. permonst.mflags1) provably always hold a value in [0, 2^32): then the port
// keeps them as JS Numbers (js/crt/int.js stores 64-bit values below 2^53 as Numbers) and
// tu.mjs can test a flag with plain `&` instead of $c.andu64.
//
// Whole-program (Program.addFacts), over every TU. A field is bounded when every way a value
// gets into it keeps it in range:
//   - an initializer (static tables: an InitListExpr of its record): a constant in range;
//   - `f = e`: e is in range (constants, reads of bounded fields, | ^ of in-range values,
//     & with an in-range value, ?: of in-range values, unsigned values of at most 32 bits);
//   - `f |= e`, `f ^= e`: e in range;  `f &= e`: always (the value only loses bits);
//   - anything else (+= -= <<= ++ --, its address taken, the record inside a union or a
//     union itself): the field is unbounded.
// Struct copies (`*p = *q`, $copyFrom, memcpy of a whole record) copy values that were
// already in a field of the same type. Reads from a save file read back what such fields
// held when saved. Fields are bounded at the greatest fixed point of the copy edges.
// bits(key) is 31 when every source stays below 2^31 (then `|` and a value use of `&` are
// plain too), 32 when below 2^32, else 0.

const kids = (n) => n.inner || [];
const LIM = 1n << 32n;

export class FieldRange {
    constructor() {
        this.src = new Map();     // field key -> [{ bits } | { dep: key } ] (in-range sources)
        this.bad = new Set();     // field keys with a store that may leave the range
        this.inUnion = new Set(); // record keys that are, or are members of, a union
        this.solved = null;
    }
    static key(rec, name) { return `${rec}.${name}`; }
    addTU(tu) {
        const S = tu.scope;
        const T = (n) => { try { return S.resolve(S.type(n.type.desugaredQualType || n.type.qualType)); } catch { return null; } };
        const is64 = (t) => !!t && t.k === 'int' && t.size === 8;
        const strip = (n) => { while (n && (n.kind === 'ImplicitCastExpr' || n.kind === 'CStyleCastExpr' || n.kind === 'ParenExpr' || n.kind === 'ConstantExpr')) n = kids(n)[0]; return n; };
        const skipP = (n) => { while (n && n.kind === 'ParenExpr') n = kids(n)[0]; return n; };
        for (const [key, r] of S.records) {
            if (!r.union) continue;
            this.inUnion.add(key);
            for (const f of r.fields) {
                let t = null;
                try { t = S.resolve(S.type(f.typeStr)); } catch { t = null; }
                while (t && t.k === 'arr') t = S.resolve(t.of);
                if (t && t.k === 'rec') this.inUnion.add(t.key);
            }
        }
        // the field key of member expression m, when it is a 64-bit integer field
        const fieldKey = (m) => {
            m = skipP(m);
            if (!m || m.kind !== 'MemberExpr' || !is64(T(m))) return null;
            let bt = T(kids(m)[0]);
            if (!bt) return null;
            if (m.isArrow) bt = bt.k === 'ptr' ? S.resolve(bt.to) : null;
            if (!bt || bt.k !== 'rec') return null;
            return FieldRange.key(bt.key, m.name);
        };
        // constant value (BigInt) of n, or null
        const fold = (n) => {
            n = skipP(n);
            if (!n) return null;
            if (n.kind === 'ConstantExpr' && n.value !== undefined) return BigInt(n.value);
            if (n.kind === 'IntegerLiteral') return BigInt(n.value);
            if (n.kind === 'CharacterLiteral') return BigInt(n.value);
            if ((n.kind === 'ImplicitCastExpr' || n.kind === 'CStyleCastExpr' || n.kind === 'ConstantExpr') && (n.castKind === undefined || n.castKind === 'IntegralCast' || n.castKind === 'NoOp')) {
                const v = fold(kids(n)[0]);
                const t = T(n);
                if (v === null || !t || t.k !== 'int') return null;
                return t.signed ? BigInt.asIntN(t.size * 8, v) : BigInt.asUintN(t.size * 8, v);
            }
            if (n.kind === 'BinaryOperator' && ['|', '&', '^', '<<', '+'].includes(n.opcode)) {
                const a = fold(kids(n)[0]), b = fold(kids(n)[1]);
                if (a === null || b === null) return null;
                const v = n.opcode === '|' ? a | b : n.opcode === '&' ? a & b : n.opcode === '^' ? a ^ b : n.opcode === '+' ? a + b : (b >= 0n && b < 64n ? a << b : null);
                const t = T(n);
                return v === null || !t || t.k !== 'int' ? null : (t.signed ? BigInt.asIntN(t.size * 8, v) : BigInt.asUintN(t.size * 8, v));
            }
            return null;
        };
        const constBits = (v) => (v >= 0n && v < (1n << 31n) ? 31 : v >= 0n && v < LIM ? 32 : 0);
        // in-range sources of expression e: [{ bits } | { dep }], or null when e may leave the range
        const sources = (e) => {
            const v = fold(e);
            if (v !== null) { const b = constBits(v); return b ? [{ bits: b }] : null; }
            e = skipP(e);
            if (!e) return null;
            if (e.kind === 'ImplicitCastExpr' || e.kind === 'CStyleCastExpr') {
                const x = kids(e)[0], tx = T(x);
                if (e.castKind === 'LValueToRValue') { const k = fieldKey(x); return k ? [{ dep: k }] : null; }
                if (e.castKind === 'IntegralCast' || e.castKind === 'NoOp') {
                    if (tx && tx.k === 'int' && !tx.signed && tx.size <= 4) return [{ bits: tx.size === 4 ? 32 : 31 }];
                    if (is64(tx)) return sources(x);
                }
                return null;
            }
            if (e.kind === 'BinaryOperator') {
                const [a, b] = kids(e);
                if (e.opcode === '|' || e.opcode === '^') { const sa = sources(a), sb = sources(b); return sa && sb ? [...sa, ...sb] : null; }
                if (e.opcode === '&') { const sa = sources(a), sb = sources(b); return sa && sb ? (sa.length <= sb.length ? sa : sb) : sa || sb; }
                return null;
            }
            if (e.kind === 'ConditionalOperator') { const [, a, b] = kids(e); const sa = sources(a), sb = sources(b); return sa && sb ? [...sa, ...sb] : null; }
            return null;
        };
        const store = (k, s) => { if (!k) return; if (!s) this.bad.add(k); else { if (!this.src.has(k)) this.src.set(k, []); this.src.get(k).push(...s); } };
        // a record initializer: positional, skipping unnamed bit-fields (clang's semantic form)
        const initList = (n) => {
            const t = T(n);
            if (!t || t.k !== 'rec') return;
            let r = null;
            try { r = S.record(t.key); } catch { return; }
            const items = n.array_filler ? (n.inner || []) : kids(n);
            if (r.union) { for (const f of r.fields) { const k = FieldRange.key(t.key, f.name); this.bad.add(k); } return; }
            const fs = r.fields.filter((f) => !(f.bits != null && !f.name));
            if (items.length > fs.length) { for (const f of r.fields) this.bad.add(FieldRange.key(t.key, f.name)); return; }
            items.forEach((it, i) => {
                let ft = null;
                try { ft = S.resolve(S.type(fs[i].typeStr)); } catch { ft = null; }
                if (!is64(ft)) return;
                const k = FieldRange.key(t.key, fs[i].name);
                if (it.kind === 'ImplicitValueInitExpr') return;   // zero
                store(k, sources(it));
            });
        };
        const walk = (n) => {
            if (!n || typeof n !== 'object') return;
            switch (n.kind) {
            case 'BinaryOperator':
                if (n.opcode === '=') store(fieldKey(kids(n)[0]), sources(kids(n)[1]));
                break;
            case 'CompoundAssignOperator': {
                const k = fieldKey(kids(n)[0]);
                if (k) {
                    if (n.opcode === '&=') break;
                    if (n.opcode === '|=' || n.opcode === '^=') store(k, sources(kids(n)[1]));
                    else this.bad.add(k);
                }
                break;
            }
            case 'UnaryOperator':
                if (['++', '--', '&'].includes(n.opcode)) { const k = fieldKey(kids(n)[0]); if (k) this.bad.add(k); }
                break;
            case 'InitListExpr': initList(n); break;
            default: break;
            }
            for (const c of kids(n)) walk(c);
            if (n.array_filler) for (const c of n.array_filler) walk(c);
        };
        walk(tu.root);
    }
    /** Solve: bits per field key (31, 32), for every bounded field. */
    solve() {
        const bits = new Map();
        for (const k of this.src.keys()) {
            const rec = k.slice(0, k.lastIndexOf('.'));
            if (!this.bad.has(k) && !this.inUnion.has(rec)) bits.set(k, 31);
        }
        // greatest fixed point: widen to 32 or drop until stable
        for (let changed = true; changed;) {
            changed = false;
            for (const [k, b] of bits) {
                let nb = 31;
                for (const s of this.src.get(k)) {
                    const sb = s.dep ? (bits.get(s.dep) || 0) : s.bits;
                    if (!sb) { nb = 0; break; }
                    if (sb > nb) nb = sb;
                }
                if (nb !== b) { changed = true; if (nb) bits.set(k, nb); else bits.delete(k); }
            }
        }
        this.solved = bits;
        return bits;
    }
    bits(key) { if (!this.solved) this.solve(); return this.solved.get(key) || 0; }
}
