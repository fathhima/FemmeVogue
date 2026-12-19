const mongoose = require('mongoose');

const colorSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 40 },
  key: { type: String, required: true, unique: true },
  isArchived: { type: Boolean, default: false }
}, { timestamps: true });

module.exports = mongoose.model('Color', colorSchema);
