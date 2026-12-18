/**
 * آزمون‌های خالص فهرست جست‌وجوی اماکن (بدون کاشی واقعی).
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { choosePoiZoom, normalizePoiName } from '../../poi-build.js';

test('place names normalize Persian letters and half-spaces', () => {
  assert.equal(normalizePoiName('  پاركينگ‌آزادی '), 'پارکینگ آزادی');
  assert.equal(normalizePoiName('کافه  نادری'), 'کافه نادری');
  assert.equal(normalizePoiName(null), '');
});

test('the index is built from zoom 14 even when metadata starts at 12', () => {
  const meta = { json: JSON.stringify({ vector_layers: [{ id: 'poi', minzoom: 12 }] }) };
  assert.equal(choosePoiZoom(meta), 14);
});

test('a file whose places start above zoom 14 uses that zoom', () => {
  const meta = { json: JSON.stringify({ vector_layers: [{ id: 'poi', minzoom: 15 }] }) };
  assert.equal(choosePoiZoom(meta), 15);
});

test('a map without poi metadata falls back to zoom 14', () => {
  assert.equal(choosePoiZoom({}), 14);
  assert.equal(choosePoiZoom({ json: 'not-json' }), 14);
});
