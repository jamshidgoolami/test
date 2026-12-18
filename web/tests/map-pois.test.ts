import test from 'node:test';
import assert from 'node:assert/strict';

import { poiCategory, poiLabelHtml, poiOrder, poiVisible } from '../src/features/map/lib/poiLabels.ts';

test('place categories resolve to their own icon and colour', () => {
  assert.equal(poiCategory('restaurant')?.glyph, 'utensils');
  assert.equal(poiCategory('parking')?.glyph, 'parking');
  assert.equal(poiCategory('fuel')?.glyph, 'fuel');
  assert.equal(poiCategory('shop')?.glyph, 'bag');
  assert.equal(poiCategory('supermarket')?.glyph, 'cart');
  assert.equal(poiCategory('hospital')?.glyph, 'cross');
  assert.equal(poiCategory('pharmacy')?.glyph, 'pill');
  assert.equal(poiCategory('hotel')?.glyph, 'bed');
  assert.equal(poiCategory('place_of_worship')?.glyph, 'worship');

  // دسته‌های متفاوت رنگ متفاوت می‌گیرند تا روی نقشه از هم جدا باشند.
  assert.notEqual(poiCategory('parking')?.color, poiCategory('restaurant')?.color);
  assert.notEqual(poiCategory('shop')?.color, poiCategory('fuel')?.color);
  assert.equal(poiCategory('unknown-class'), null);
});

test('place categories appear progressively by zoom and priority', () => {
  assert.equal(poiVisible('parking', 14), true);
  assert.equal(poiVisible('restaurant', 14), true);
  assert.equal(poiVisible('toilets', 14), false);
  assert.equal(poiVisible('toilets', 16), true);
  assert.equal(poiVisible('unknown-class', 20), false);
  assert.ok(poiOrder('parking') < poiOrder('shop'));
});

test('place icon and name are one escaped element', () => {
  const html = poiLabelHtml('<b>"Qom" & Co</b>', 'restaurant');
  assert.ok(html);
  assert.match(html!, /class="nw-poi"/);
  assert.match(html!, /class="nw-poi-icon"/);
  assert.match(html!, /class="nw-poi-name"/);
  assert.ok(html!.includes('&lt;b&gt;&quot;Qom&quot; &amp; Co&lt;/b&gt;'));
  assert.ok(!html!.includes('<b>'));
  assert.equal(poiLabelHtml('Place', 'unknown-class'), null);
});
