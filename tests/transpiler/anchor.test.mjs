// transpiler/emit/anchor.mjs: data-module literals laid over the baseline's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { anchoredLiterals, literalsOf, lit, commonPairs } from '../../transpiler/emit/anchor.mjs';

const bytes = (s) => Buffer.from(s, 'latin1');
const value = (parts) => Function(`return ${parts.join('+') || '""'}`)();
/** A baseline module's literals for text, split every n bytes as data.mjs once did. */
function baseline(text, n = 100) {
    const b = bytes(text), parts = [];
    for (let i = 0; i < b.length; i += n) parts.push(lit(b.subarray(i, i + n)));
    return literalsOf(`export default ${parts.join(' +\n    ')};\n`);
}
const lines = (k, tag = '') => Array.from({ length: k }, (_, i) => `line ${i} ${tag}${'x'.repeat(i % 37)}\n`).join('');

test('an unchanged file keeps every baseline literal', () => {
    const t = lines(200), base = baseline(t);
    assert.deepEqual(anchoredLiterals(base, bytes(t)), base.map((c) => c.text));
});
test('an edit costs only the literals it touches', () => {
    const t = lines(300), base = baseline(t);
    const edited = t.replace('line 0 \n', 'a longer first line, as in a new $NHDT-Header$\n').replace('line 150 ', 'line one hundred and fifty ');
    const parts = anchoredLiterals(base, bytes(edited));
    assert.equal(value(parts), edited);
    const kept = new Set(base.map((c) => c.text)), fresh = parts.filter((p) => !kept.has(p));
    assert.ok(fresh.length <= 6, `${fresh.length} new literals`);
    assert.ok(parts.length - fresh.length >= base.length - 4);
});
test('bytes outside ASCII, a file with no newline, no baseline', () => {
    const t = 'S_vwall: \\x78\n\x0e\x0f\x7f\xff tail';
    assert.equal(value(anchoredLiterals(baseline(t, 7), bytes(t + '!'))), t + '!');
    assert.equal(value(anchoredLiterals(null, bytes(t))), t);
    assert.deepEqual(anchoredLiterals(null, bytes('')), []);
});
test('commonPairs is a longest common subsequence', () => {
    let seed = 1;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let t = 0; t < 500; t++) {
        const r = () => Array.from({ length: rnd(14) }, () => 'abc'[rnd(3)]);
        const a = r(), b = r(), p = commonPairs(a, b);
        const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
        for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
        assert.equal(p.length, dp[0][0]);
        p.forEach(([i, j], q) => { assert.equal(a[i], b[j]); if (q) assert.ok(i > p[q - 1][0] && j > p[q - 1][1]); });
    }
});
