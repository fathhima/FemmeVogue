const Color = require('../../models/color');
const Variant = require('../../models/productVarients');
const { normalizeColorName } = require('../../utils/colors');

// Register historical variant colors without changing the variants or restoring archived colors.
let initialization;
async function seedColors() {
  const existing = await Variant.distinct('color');
  const colors = new Map();
  for (const value of ['Red', 'Blue', 'Green', 'White', ...existing]) {
    try {
      const color = normalizeColorName(value);
      if (!colors.has(color.key)) colors.set(color.key, color);
    } catch (_) {
      // Legacy variant values remain visible in their existing product editor.
    }
  }
  await Color.init();
  if (colors.size) {
    try {
      await Color.bulkWrite([...colors.values()].map(color => ({
        updateOne: { filter: { key: color.key }, update: { $setOnInsert: { ...color, isArchived: false } }, upsert: true, timestamps: false }
      })), { ordered: false });
    } catch (error) {
      // Multiple app instances can register the same legacy color concurrently.
      if (!error.writeErrors?.length || error.writeErrors.some(item => item.code !== 11000)) throw error;
    }
  }
}

function initializeColors() {
  if (!initialization) initialization = seedColors().catch(error => { initialization = undefined; throw error; });
  return initialization;
}

async function create(req, res) {
  try {
    const color = normalizeColorName(req.body.name);
    await initializeColors();
    const existing = await Color.findOne({ key: color.key });
    if (existing) return res.status(409).json({ success: false, message: existing.isArchived ? 'This color is archived. Restore it instead.' : 'This color already exists.' });
    const created = await Color.create(color);
    return res.status(201).json({ success: true, color: created });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, message: 'This color already exists.' });
    if (error.message?.startsWith('Enter a color') || error.message?.startsWith('Use a color')) return res.status(400).json({ success: false, message: error.message });
    console.error('Create color:', error.message);
    return res.status(500).json({ success: false, message: 'Could not add color.' });
  }
}

async function setArchived(req, res) {
  if (typeof req.body.isArchived !== 'boolean') return res.status(400).json({ success: false, message: 'Invalid color status.' });
  try {
    await initializeColors();
    const color = await Color.findByIdAndUpdate(req.params.id, { isArchived: req.body.isArchived }, { new: true });
    if (!color) return res.status(404).json({ success: false, message: 'Color not found.' });
    return res.json({ success: true, color });
  } catch (error) {
    if (error.name === 'CastError') return res.status(400).json({ success: false, message: 'Invalid color.' });
    console.error('Update color:', error.message);
    return res.status(500).json({ success: false, message: 'Could not update color.' });
  }
}

module.exports = { initializeColors, create, setArchived };
