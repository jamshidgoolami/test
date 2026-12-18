import test from 'node:test';
import assert from 'node:assert/strict';

import { poiLabel } from '../src/features/map/lib/poiLabels.ts';
import { mergePois, normalizePoiQuery, searchPois } from '../src/features/map/lib/poiSearch.ts';

const items = [
  { name: 'رستوران شمشیری', cls: 'restaurant', lat: 35.7, lng: 51.4 },
  { name: 'پارکینگ آزادی', cls: 'parking', lat: 35.71, lng: 51.41 },
  { name: 'پمپ بنزین شهید بهشتی', cls: 'fuel', lat: 35.72, lng: 51.42 },
  { name: 'کافه نادری', cls: 'cafe', lat: 35.73, lng: 51.43 },
  { name: 'مجتمع پذیرایی', cls: 'cafe', lat: 35.74, lng: 51.44 },
];

test('searching places normalizes Persian letters and half-spaces', () => {
  assert.equal(normalizePoiQuery('  پاركينگ‌آزادی  '), 'پارکینگ آزادی');
  const hits = searchPois(items, 'پاركينگ');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].name, 'پارکینگ آزادی');
});

test('a place name match comes before a category-only match', () => {
  const hits = searchPois(items, 'کافه');
  assert.equal(hits[0].name, 'کافه نادری');
  assert.ok(hits.some((h) => h.name === 'مجتمع پذیرایی'));
  assert.ok(hits.indexOf(hits.find((h) => h.name === 'کافه نادری')!) < hits.indexOf(hits.find((h) => h.name === 'مجتمع پذیرایی')!));
});

test('places can be found by their Persian category', () => {
  assert.equal(poiLabel('fuel'), 'پمپ بنزین');
  assert.equal(poiLabel('unknown-class'), 'مکان');
  const hits = searchPois(items, 'پمپ بنزین');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].cls, 'fuel');
});

test('empty queries and missing coordinates never produce results', () => {
  assert.deepEqual(searchPois(items, '   '), []);
  assert.deepEqual(searchPois(items, 'رستوران', 0), []);
  const broken = [{ name: 'رستوران بی‌مختصات', cls: 'restaurant', lat: Number.NaN, lng: 51.4 }];
  assert.deepEqual(searchPois(broken, 'رستوران'), []);
});

test('global and current-view matches merge once per place', () => {
  const global = [{ name: 'پارکینگ آزادی', cls: 'parking', lat: 35.71, lng: 51.41 }];
  const merged = mergePois(global, items);
  assert.equal(merged.filter((p) => p.name === 'پارکینگ آزادی').length, 1);
  assert.equal(merged.length, items.length);
  // انتخاب از نتیجه‌های سراسری هم در همان جست‌وجو دیده می‌شود.
  const hits = searchPois(merged, 'رستوران');
  assert.equal(hits[0].name, 'رستوران شمشیری');
});

test('the result list honors the requested limit', () => {
  const many = Array.from({ length: 30 }, (_, i) => ({
    name: `فروشگاه شماره ${i}`,
    cls: 'shop',
    lat: 35.7 + i / 1000,
    lng: 51.4,
  }));
  assert.equal(searchPois(many, 'فروشگاه', 8).length, 8);
  assert.equal(searchPois(many, 'فروشگاه', 3).length, 3);
});
