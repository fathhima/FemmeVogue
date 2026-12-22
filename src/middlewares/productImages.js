const fs = require('fs/promises');
const { uploadFile, deleteKey, keyForFilename } = require('../config/productImages');

async function cleanupUploads(req) {
  const files = Object.values(req.files || {}).flat();
  for (const file of files) {
    if (file.s3Key) {
      try { await deleteKey(file.s3Key); }
      catch (error) { console.error('Could not remove uploaded S3 image:', file.s3Key, error.message); }
    }
    if (file.path) await fs.unlink(file.path).catch(error => {
      if (error.code !== 'ENOENT') console.error('Could not remove temporary image:', error.message);
    });
  }
}

async function storeProductImages(req, res, next) {
  try {
    for (const file of Object.values(req.files || {}).flat()) {
      // Record the key before uploading so a failed or interrupted request can be cleaned up.
      file.s3Key = keyForFilename(file.filename);
      await uploadFile(file.filename, file.path);
      await fs.unlink(file.path);
      delete file.path;
    }
    next();
  } catch (error) {
    await cleanupUploads(req);
    console.error('Product image upload failed:', error.message);
    res.status(400).json({ success: false, message: 'Could not upload product images. Check the images and storage configuration.' });
  }
}
module.exports = { cleanupUploads, storeProductImages };
