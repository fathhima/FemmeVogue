/* global __dirname */
// Dry run by default. Copies referenced files without changing MongoDB or deleting files.
const process = require('node:process');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', 'src', '.env') });
const fs = require('fs/promises');
const { createReadStream } = require('fs');
const { createHash } = require('crypto');
const mongoose = require('mongoose');
const Products = require('../src/models/products');
const { keyForFilename, uploadFile, getImage } = require('../src/config/productImages');

async function hashStream(stream) {
  const hash = createHash('sha256');
  for await (const chunk of stream) hash.update(chunk);
  return hash.digest('hex');
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some(arg => arg !== '--apply')) throw new Error('Usage: node scripts/migrate-product-images.js [--apply]');
  const apply = args.includes('--apply');
  if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI in src/.env or the environment');
  if (apply && (!process.env.S3_BUCKET || !process.env.AWS_REGION)) throw new Error('Set S3_BUCKET and AWS_REGION before using --apply');
  const uploadDir = path.resolve(process.env.IMAGE_MIGRATION_DIR || path.join(__dirname, '..', 'src', 'public', 'uploads'));
  await mongoose.connect(process.env.MONGODB_URI);
  const products = await Products.find({}, { image: 1, colorImages: 1 }).lean();
  const references = new Set();
  for (const product of products) {
    for (const value of product.image || []) references.add(value);
    for (const gallery of product.colorImages || []) for (const value of gallery.images || []) references.add(value);
  }
  console.log(`${apply ? 'APPLY' : 'DRY RUN'}: ${products.length} products, ${references.size} distinct image references`);
  console.log(`Image directory: ${uploadDir}`);
  let missing = 0, copied = 0, unchanged = 0;
  for (const reference of references) {
    if (typeof reference !== 'string' || !reference.startsWith('uploads/') || !keyForFilename(reference.slice(8))) {
      console.error(`Unsupported image reference: ${String(reference)}`); missing++; continue;
    }
    const filename = reference.slice(8);
    const filePath = path.join(uploadDir, filename);
    try {
      const stat = await fs.stat(filePath);
      if (!stat.isFile()) throw new Error('not a file');
    } catch (error) { console.error(`Missing or unreadable: ${reference} (${error.message})`); missing++; continue; }
    if (!apply) continue;
    const localHash = await hashStream(createReadStream(filePath));
    let existing;
    try { existing = await getImage(filename); }
    catch (error) {
      if (error.name !== 'NoSuchKey' && error.$metadata?.httpStatusCode !== 404) throw error;
    }
    if (existing) {
      if (await hashStream(existing.Body) !== localHash) throw new Error(`S3 object differs from local file; refusing to overwrite ${reference}`);
      unchanged++; continue;
    }
    await uploadFile(filename, filePath, { onlyIfMissing: true });
    const uploaded = await getImage(filename);
    if (await hashStream(uploaded.Body) !== localHash) throw new Error(`S3 verification failed for ${reference}`);
    copied++;
  }
  console.log(`Result: ${missing} missing or unsupported, ${copied} copied and verified, ${unchanged} already matching`);
  if (missing) process.exitCode = 1;
}
main().catch(error => { console.error('Migration failed:', error.message); process.exitCode = 1; }).finally(() => mongoose.disconnect());
