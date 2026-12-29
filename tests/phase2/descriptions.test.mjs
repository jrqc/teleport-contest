// tests/phase2/descriptions.test.mjs: the rules of des.map_description (phase2/extensions/
// API.md section 4; js/adapter/extensions/descriptions.js), on the hero's level of a fresh engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeSquare, descriptionAt, resetDescriptions } from '../../js/adapter/extensions/descriptions.js';
import { S } from '../../js/nh/defsym.h.js';
import { CLR, NO_COLOR } from '../../js/nh/color.h.js';

test('a description keeps what the module gave and what NetHack draws', () => {
    resetDescriptions();
    assert.equal(describeSquare(10, 5, { text: 'a worn groove in the floor', glyph: 'S_corr' }), null);
    assert.deepEqual(descriptionAt(10, 5), { text: 'a worn groove in the floor', glyph: 'S_corr', symbol: S.corr, character: 0, colorIndex: -1 });
    assert.equal(describeSquare(11, 5, { text: 'a long lever', glyph: '^' }), null);
    assert.equal(descriptionAt(11, 5).character, '^'.charCodeAt(0));
    assert.equal(describeSquare(12, 5, { text: 'a golden tree', glyph: 'S_tree', color: 'yellow' }), null);
    assert.equal(descriptionAt(12, 5).colorIndex, CLR.YELLOW);
    assert.equal(describeSquare(13, 5, { text: 'plain', color: 'no color' }), null);
    assert.equal(descriptionAt(13, 5).colorIndex, NO_COLOR);
    assert.equal(descriptionAt(14, 5), undefined);
});

test('a description is refused for its square, text, glyph or color', () => {
    resetDescriptions();
    const refused = (x, y, fields, why) => assert.match(describeSquare(x, y, fields), why);
    refused(0, 5, { text: 'x' }, /off the map/);
    refused(80, 5, { text: 'x' }, /off the map/);
    refused(5, 21, { text: 'x' }, /off the map/);
    refused(5, 5, { text: '' }, /1 to 160 characters/);
    refused(5, 5, { text: 'x'.repeat(161) }, /1 to 160 characters/);
    refused(5, 5, { text: 'two\nlines' }, /line break/);
    refused(5, 5, { text: 'x', glyph: ' ' }, /glyph/);
    refused(5, 5, { text: 'x', glyph: 'ab' }, /glyph/);
    refused(5, 5, { text: 'x', glyph: 'S_ANT' }, /glyph/);   // a monster class, not a map symbol
    refused(5, 5, { text: 'x', color: 'lightblue' }, /color/);
    assert.equal(describeSquare(5, 5, { text: 'x'.repeat(160) }), null);
    refused(5, 5, { text: 'again' }, /already has a description/);
});
