const process = require('node:process');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { createReadStream } = require('fs');
const fs = require('fs/promises');
const path = require('path');
const sharp = require('sharp');

let client;
function bucket() {
  if (!process.env.S3_BUCKET || !process.env.AWS_REGION) throw new Error('S3_BUCKET and AWS_REGION must be configured');
  return process.env.S3_BUCKET;
}
function s3() {
  if (!client) client = new S3Client({ region: process.env.AWS_REGION });
  return client;
}
function keyForFilename(filename) {
  if (typeof filename !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.(?:jpe?g|png)$/i.test(filename)) return null;
  return `products/${filename}`;
}
function imagePathForFile(file) {
  if (!keyForFilename(file.filename)) throw new Error('Invalid image filename');
  return `uploads/${file.filename}`;
}
async function uploadFile(filename, filePath, options = {}) {
  const key = keyForFilename(filename);
  if (!key) throw new Error('Invalid image filename');
  const metadata = await sharp(filePath, { limitInputPixels: 40000000 }).metadata();
  const expected = path.extname(filename).toLowerCase() === '.png' ? 'png' : 'jpeg';
  if (metadata.format !== expected) throw new Error('Image content must match its JPEG or PNG extension');
  const stat = await fs.stat(filePath);
  const targetBucket = bucket();
  const stream = createReadStream(filePath);
  try {
    await s3().send(new PutObjectCommand({ Bucket: targetBucket, Key: key, Body: stream, ContentLength: stat.size, ContentType: expected === 'png' ? 'image/png' : 'image/jpeg', ...(options.onlyIfMissing ? { IfNoneMatch: '*' } : {}) }));
  } finally {
    stream.destroy();
  }
  return key;
}
async function deleteKey(key) {
  if (!key || !keyForFilename(key.slice('products/'.length)) || !key.startsWith('products/')) throw new Error('Invalid image key');
  await s3().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
}
async function getImage(filename) {
  const key = keyForFilename(filename);
  if (!key) return null;
  return s3().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
}
module.exports = { keyForFilename, imagePathForFile, uploadFile, deleteKey, getImage };
