const matchesPriceRanges = (price, ranges) => {
  if (price == null) return false;
  return ranges.some(range => {
    if (range === '5000+') return price >= 5000;
    const match = /^(\d+)-(\d+)$/.exec(range);
    return match && price >= Number(match[1]) && price <= Number(match[2]);
  });
};

const sortCatalog = (items, sort) => {
  const comparePrice = (a, b, direction) => {
    if (a.finalPrice == null) return b.finalPrice == null ? 0 : 1;
    if (b.finalPrice == null) return -1;
    return direction * (a.finalPrice - b.finalPrice);
  };
  return items.sort((a, b) => {
    if (sort === 'price-low') return comparePrice(a, b, 1);
    if (sort === 'price-high') return comparePrice(a, b, -1);
    if (sort === 'a-z') return a.brandName.localeCompare(b.brandName);
    if (sort === 'z-a') return b.brandName.localeCompare(a.brandName);
    if (sort === 'popularity') return (b.soldCount || 0) - (a.soldCount || 0);
    return new Date(b.createdAt) - new Date(a.createdAt);
  });
};

const { priceWithOffers } = require('./offer');

const catalogPrice = (variants, offers) => {
  const active = (variants || []).filter(variant => !variant.isDeleted);
  const available = active.filter(variant => variant.stock > 0);
  const candidates = available.length ? available : active;
  if (!candidates.length) return { originalPrice: null, finalPrice: null, discountAmount: 0, hasOffer: false, outOfStock: true };
  const prices = candidates.map(variant => priceWithOffers(variant, offers));
  const lowest = prices.reduce((best, current) => current.finalPrice < best.finalPrice ? current : best);
  return { ...lowest, outOfStock: !available.length };
};
module.exports = { catalogPrice, matchesPriceRanges, sortCatalog };
