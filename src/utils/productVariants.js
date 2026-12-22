const { imagePathForFile } = require('../config/productImages');
// Each uploaded color photo has a matching color in the multipart manifest.
function parseProductVariants(raw) {
  const variants = JSON.parse(raw || '[]');
  if (!Array.isArray(variants) || variants.length === 0) throw new Error('Add at least one variant.');
  const keys = new Set();
  return variants.map(v => {
    const size = String(v.size || '').trim().toUpperCase();
    const color = String(v.color || '').trim();
    const price = Number(v.price), stock = Number(v.stock);
    if (!size || !color || (v.price === '' || v.price == null) || !Number.isFinite(price) || price <= 0 || (v.stock === '' || v.stock == null) || !Number.isInteger(stock) || stock < 0) throw new Error('Enter a valid size, color, price and stock for every variant.');
    const key = `${size}|${color.normalize('NFKC').replace(/\s+/gu, ' ').toLocaleLowerCase('en-US')}`;
    if (keys.has(key)) throw new Error('Each size and color combination must be unique.');
    keys.add(key);
    return { _id: v._id || null, size, color, price, stock };
  });
}

function mergeColorImages(req, existing, variants, requiredColors) {
  const manifest = JSON.parse(req.body.colorImageColors || '[]');
  const files = req.files?.colorImages || [];
  if (!Array.isArray(manifest) || manifest.length !== files.length) throw new Error('Invalid color photo uploads.');
  const validColors = new Map(variants.map(v => [v.color.toLowerCase(), v.color]));
  const galleries = new Map((existing || []).map(g => [g.color.toLowerCase(), { color: g.color, images: [...g.images] }]));
  const replacements = new Map();
  files.forEach((file, index) => {
    const key = String(manifest[index] || '').trim().toLowerCase();
    if (!validColors.has(key)) throw new Error('A photo has an invalid color.');
    if (!replacements.has(key)) replacements.set(key, []);
    replacements.get(key).push(imagePathForFile(file));
  });
  for (const [key, images] of replacements) galleries.set(key, { color: validColors.get(key), images });
  for (const key of requiredColors) if (!galleries.get(key)?.images.length) throw new Error(`Add photos for ${validColors.get(key)}.`);
  return [...galleries.values()].filter(g => validColors.has(g.color.toLowerCase()));
}

module.exports = { parseProductVariants, mergeColorImages };
