/* global __dirname */
const process = require('node:process');
const express = require('express');
const path = require('path');
const { pipeline } = require('stream');
const { getImage, keyForFilename } = require('../config/productImages');

const router = express.Router();
function serveLocal(filename, res, next) {
  res.set('X-Content-Type-Options', 'nosniff');
  res.sendFile(filename, { root: path.join(__dirname, '..', 'public', 'uploads'), dotfiles: 'deny' }, error => {
    if (error) return error.status === 404 || error.code === 'ENOENT' ? res.sendStatus(404) : next(error);
  });
}
router.get('/:filename', async (req, res, next) => {
  if (!keyForFilename(req.params.filename)) return res.sendStatus(404);
  // Existing local files continue to work while the migration is in progress.
  if (!process.env.S3_BUCKET) return serveLocal(req.params.filename, res, next);
  try {
    const object = await getImage(req.params.filename);
    if (!object || !object.Body) return res.sendStatus(404);
    res.set('Content-Type', object.ContentType || 'application/octet-stream');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cache-Control', 'public, max-age=3600');
    if (object.ContentLength != null) res.set('Content-Length', String(object.ContentLength));
    pipeline(object.Body, res, error => { if (error) console.error('Image stream failed:', error.message); });
  } catch (error) {
    if (error.name === 'NoSuchKey' || error.$metadata?.httpStatusCode === 404) return serveLocal(req.params.filename, res, next);
    console.error('S3 image read failed:', error.message);
    res.sendStatus(502);
  }
});
module.exports = router;
