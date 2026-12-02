// anchor.mjs: data-module literals anchored to the Phase 2 baseline's (transpiler/emit/data.mjs).
//
// Phase 2's code-delta score (phase2/README.md) costs every line of js/ that differs from the
// baseline commit. A data module is a file split into ~100-byte string literals, one per line;
// re-splitting a changed file from its start would shift every literal after the first edit,
// so one changed header line costs the whole file (tribute: 415 KB for one line).
//
// Instead the new bytes are laid over the baseline module's literals: the two versions of the
// file are diffed by lines (Myers), and every baseline literal whose bytes lie inside a run of
// unchanged lines is emitted again, verbatim, where those bytes now sit. Only the bytes between
// kept literals get new literals (split at 100 bytes). An unchanged file reproduces its
// baseline module exactly; a changed one costs its edits plus at most one broken literal on
// each side of each edit. The literals still concatenate to the file's bytes exactly.

/** A byte string as a JS string literal: printable ASCII as is, \" \\ \n \t, else \xHH. */
export function lit(b) {
    let s = '"';
    for (const c of b) {
        if (c === 0x22) s += '\\"'; else if (c === 0x5c) s += '\\\\'; else if (c === 10) s += '\\n'; else if (c === 9) s += '\\t';
        else if (c >= 32 && c < 127) s += String.fromCharCode(c); else s += '\\x' + c.toString(16).padStart(2, '0');
    }
    return s + '"';
}

/** The literals of a data module, in order: [{ text, bytes }] (lit's escapes only). */
export function literalsOf(src) {
    const out = [], re = /"((?:[^"\\]|\\.)*)"/g, body = src.slice(src.indexOf('export default'));
    for (let m; (m = re.exec(body));) {
        const t = m[1], b = [];
        for (let i = 0; i < t.length; i++) {
            if (t[i] !== '\\') { b.push(t.charCodeAt(i)); continue; }
            const e = t[++i];
            if (e === 'n') b.push(10); else if (e === 't') b.push(9);
            else if (e === 'x') { b.push(parseInt(t.slice(i + 1, i + 3), 16)); i += 2; } else b.push(e.charCodeAt(0));
        }
        out.push({ text: m[0], bytes: Uint8Array.from(b) });
    }
    return out;
}

/** [start, end) of each line, its newline included. */
function lineSpans(b) {
    const spans = [];
    let s = 0;
    for (let i = 0; i < b.length; i++) if (b[i] === 10) { spans.push([s, i + 1]); s = i + 1; }
    if (s < b.length) spans.push([s, b.length]);
    return spans;
}

/** Myers' O(ND) diff: the [i, j] index pairs of equal elements in a longest common subsequence. */
export function commonPairs(a, b) {
    const n = a.length, m = b.length, off = n + m + 1;
    const v = new Int32Array(2 * off + 1), trace = [];
    // whether diagonal k is reached from diagonal k + 1 (a step down in b) at edit distance d
    const fromAbove = (get, k, d) => k === -d || (k !== d && get(k - 1) < get(k + 1));
    search: for (let d = 0; d <= n + m; d++) {
        trace.push(v.slice(off - d - 1, off + d + 2));   // v[-d-1 .. d+1] before step d
        for (let k = -d; k <= d; k += 2) {
            let x = fromAbove((i) => v[off + i], k, d) ? v[off + k + 1] : v[off + k - 1] + 1, y = x - k;
            while (x < n && y < m && a[x] === b[y]) { x++; y++; }
            v[off + k] = x;
            if (x >= n && y >= m) break search;
        }
    }
    const pairs = [];
    let x = n, y = m;
    for (let d = trace.length - 1; d >= 0; d--) {
        const t = trace[d], get = (i) => t[i + d + 1];
        const k = x - y, pk = fromAbove(get, k, d) ? k + 1 : k - 1;
        const px = get(pk), py = px - pk;
        while (x > px && y > py) pairs.push([--x, --y]);
        x = px; y = py;
    }
    return pairs.reverse();
}

/**
 * The literals for bytes nb, anchored to a baseline module's literals (literalsOf); with no
 * baseline, plain 100-byte splits.
 */
export function anchoredLiterals(base, nb) {
    const fresh = [];
    let pos = 0;
    const freshTo = (to) => { for (; pos < to; pos = Math.min(pos + 100, to)) fresh.push(lit(nb.subarray(pos, Math.min(pos + 100, to)))); };
    if (!base) { freshTo(nb.length); return fresh; }
    const ob = new Uint8Array(base.reduce((a, c) => a + c.bytes.length, 0));
    base.reduce((o, c) => { ob.set(c.bytes, o); return o + c.bytes.length; }, 0);
    const text = (b, [s, e]) => Buffer.from(b.subarray(s, e)).toString('latin1');
    const ol = lineSpans(ob), nl = lineSpans(nb);
    // runs of unchanged lines: { os, oe } in the baseline bytes, ns where they start now
    const runs = [];
    for (const [i, j] of commonPairs(ol.map((s) => text(ob, s)), nl.map((s) => text(nb, s)))) {
        const r = runs.at(-1);
        if (r && r.i + 1 === i && r.j + 1 === j) { r.oe = ol[i][1]; r.i = i; r.j = j; }
        else runs.push({ os: ol[i][0], oe: ol[i][1], ns: nl[j][0], i, j });
    }
    let o = 0, ri = 0;
    for (const c of base) {
        const s = o, e = (o += c.bytes.length);
        while (ri < runs.length && runs[ri].oe < e) ri++;
        const r = runs[ri];
        if (!r || s < r.os || e > r.oe) continue;   // not wholly inside unchanged lines
        const ns = s - r.os + r.ns;
        if (ns < pos) continue;
        freshTo(ns);
        fresh.push(c.text);
        pos = ns + c.bytes.length;
    }
    freshTo(nb.length);
    return fresh;
}
