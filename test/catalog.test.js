const test = require('node:test');
const assert = require('node:assert/strict');
const { matchesPriceRanges, sortCatalog } = require('../src/utils/catalog');
const Offer = require('../src/models/offer');
const { calculateFinalPrice } = require('../src/utils/offer');

test('price filters use the displayed price and support multiple ranges', () => {
  assert.equal(matchesPriceRanges(750, ['500-1000']), true);
  assert.equal(matchesPriceRanges(1500, ['500-1000', '5000+']), false);
  assert.equal(matchesPriceRanges(5500, ['500-1000', '5000+']), true);
  assert.equal(matchesPriceRanges(null, ['0-500']), false);
});

test('price sorting places unavailable prices last in either direction', () => {
  const items = [{ finalPrice: 300 }, { finalPrice: null }, { finalPrice: 100 }];
  assert.deepEqual(sortCatalog([...items], 'price-low').map(item => item.finalPrice), [100, 300, null]);
  assert.deepEqual(sortCatalog([...items], 'price-high').map(item => item.finalPrice), [300, 100, null]);
});

test('offer calculation handles both a variant and a numeric price', async () => {
  const originalFind = Offer.find;
  Offer.find = () => ({ sort: async () => [{ discountType: 'percentage', discountValue: 10, minPurchaseAmount: 0 }] });
  try {
    const product = { _id: 'product', category: { _id: 'category' } };
    assert.equal((await calculateFinalPrice(product, { price: 1000 })).finalPrice, 900);
    assert.equal((await calculateFinalPrice(product, 1000)).finalPrice, 900);
  } finally {
    Offer.find = originalFind;
  }
});
