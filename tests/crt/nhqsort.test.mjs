// nh_deterministic_qsort override: stable, same comparator sequence sync and async,
// pointer arrays and record arrays.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nh_deterministic_qsort, nh_deterministic_qsort$async, bsearch } from '../../js/crt/qsort.js';
import { Ptr, recArray } from '../../js/crt/mem.js';

class R { constructor() { this.k = 0; this.tag = 0; } $copyFrom(s) { this.k = s.k; this.tag = s.tag; return this; } $clone() { return new R().$copyFrom(this); } }

test('pointer array: stable by index, comparator sees element pointers', async () => {
    const mk = () => { const objs = [3, 1, 3, 2, 1, 3, 0, 2].map((k, i) => ({ k, i })); return new Ptr(objs.slice(), 0); };
    const log1 = [], log2 = [];
    const cmp = (log) => (pa, pb) => { const a = pa.get(0), b = pb.get(0); log.push(`${a.i}:${b.i}`); return a.k - b.k; };
    const p1 = mk(); nh_deterministic_qsort(p1, 8, 8, cmp(log1));
    const p2 = mk(); await nh_deterministic_qsort$async(p2, 8, 8, async (a, b) => cmp(log2)(a, b));
    assert.deepEqual(p1.buf.map((o) => o.i), [6, 1, 4, 3, 7, 0, 2, 5]);
    assert.deepEqual(p2.buf.map((o) => o.i), p1.buf.map((o) => o.i));
    assert.deepEqual(log2, log1);
});
test('record array: elements move by value, identities stay at positions', () => {
    const a = recArray(R, 5);
    [4, 2, 4, 1, 2].forEach((k, i) => { a[i].k = k; a[i].tag = i; });
    const ids = a.slice();
    nh_deterministic_qsort(a[0], 5, 8, (x, y) => x.k - y.k);
    assert.deepEqual(a.map((r) => r.tag), [3, 1, 4, 0, 2]);
    assert.ok(a.every((r, i) => r === ids[i] && r.__idx === i));
});
test('pointer array of records: pointers move, the records they point to are untouched', async () => {
    // struct monst *arr[] (hack.c notice_mons), struct symparse *[] (symbols.c search_loadsyms)
    for (const sort of [nh_deterministic_qsort, nh_deterministic_qsort$async]) {
        const recs = [3, 1, 2, 1].map((k, i) => { const r = new R(); r.k = k; r.tag = i; return r; });
        const p = new Ptr(recs.slice(), 0);
        await sort(p, 4, 8, (pa, pb) => pa.get(0).k - pb.get(0).k);
        assert.deepEqual(p.buf.map((r) => r.tag), [1, 3, 2, 0]);
        assert.ok(p.buf.every((r) => recs.includes(r)));
        assert.deepEqual(recs.map((r) => [r.k, r.tag]), [[3, 0], [1, 1], [2, 2], [1, 3]]);
    }
});
test('struct array and array rows: elements move by value', () => {
    const a = recArray(R, 4);
    [3, 1, 2, 1].forEach((k, i) => { a[i].k = k; a[i].tag = i; });
    nh_deterministic_qsort(a[0], 4, 8, (x, y) => x.k - y.k);
    assert.deepEqual(a.map((r) => [r.k, r.tag]), [[1, 1], [1, 3], [2, 2], [3, 0]]);
    const rows = [Int8Array.of(3), Int8Array.of(1), Int8Array.of(2)];   // char names[3][1]
    const keep = rows.slice();
    nh_deterministic_qsort(new Ptr(rows, 0), 3, 1, (x, y) => x.get(0)[0] - y.get(0)[0]);
    assert.deepEqual(rows.map((r) => r[0]), [1, 2, 3]);
    assert.ok(rows.every((r, i) => r === keep[i]));
});
test('bsearch: Darwin probe order, pointer and record arrays, empty and one element', () => {
    const ref = (n, cmp) => {   // FreeBSD bsearch.c, on indices
        let lo = 0; const seen = [];
        for (let lim = n; lim !== 0; lim >>= 1) {
            const i = lo + (lim >> 1); seen.push(i);
            const c = cmp(i); if (c === 0) return { i, seen }; if (c > 0) { lo = i + 1; lim--; }
        }
        return { i: -1, seen };
    };
    const keys = [1, 3, 3, 3, 5, 8, 9];
    for (const key of [0, 1, 3, 4, 8, 9, 10]) {
        const seen = [];
        const p = bsearch(key, new Ptr(keys.slice(), 0), keys.length, 4, (k, q) => { seen.push(q.off); return k - q.get(0); });
        const r = ref(keys.length, (i) => key - keys[i]);
        assert.deepEqual(seen, r.seen);
        assert.equal(p === null ? -1 : p.off, r.i);
        const a = recArray(R, keys.length);
        keys.forEach((k, i) => { a[i].k = k; });
        const q = bsearch(key, a[0], keys.length, 8, (k, rec) => k - rec.k);
        assert.equal(q === null ? -1 : q.__idx, r.i);
    }
    assert.equal(bsearch(1, new Ptr([], 0), 0, 4, () => 0), null);
    const one = new Ptr([7], 0);
    assert.equal(bsearch(7, one, 1, 4, (k, q) => k - q.get(0)), one);
});
