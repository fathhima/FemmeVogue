const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
process.env.RAZORPAY_KEY_ID = 'rzp_test_example';
process.env.RAZORPAY_KEY_SECRET = 'test-secret';
process.env.GOOGLE_CLIENT_ID = 'test-client';
process.env.GOOGLE_CLIENT_SECRET = 'test-secret';
process.env.GOOGLE_CALLBACK_URL = 'http://localhost:3000/auth/google/callback';

const User = require('../src/models/user');
const Product = require('../src/models/products');
const { addToWishlist, wishlistState } = require('../src/controller/userController/user');

const response = () => ({
  statusCode: 200,
  status(code) { this.statusCode = code; return this; },
  json(data) { this.body = data; return this; },
});

test('wishlist toggle and account state use product IDs and reject invalid requests', async () => {
  const id = new mongoose.Types.ObjectId();
  const userId = new mongoose.Types.ObjectId();
  let wishlist = [];
  Product.exists = async () => true;
  User.findOneAndUpdate = async (query, pipeline) => {
    assert.equal(String(query._id), String(userId));
    const condition = pipeline[0].$set.wishlist.$cond;
    assert.equal(String(condition[0].$in[0]), String(id));
    assert(condition[1].$filter);
    assert(condition[2].$concatArrays);
    const found = wishlist.some(item => String(item.product) === String(id));
    wishlist = found ? [] : [{ product: id }];
    return { wishlist };
  };
  User.findById = () => ({ select() { return this; }, populate() { return this; },
    lean: async () => ({ wishlist: [...wishlist.map(item => ({ product: { _id: item.product } })), { product: null }] }) });

  let res = response();
  await addToWishlist({ session: {}, params: { id: String(id) } }, res);
  assert.equal(res.statusCode, 401);
  res = response();
  await addToWishlist({ session: { user: { _id: userId } }, params: { id: 'invalid' } }, res);
  assert.equal(res.statusCode, 400);
  res = response();
  const req = { session: { user: { _id: userId } }, params: { id: String(id) } };
  await addToWishlist(req, res);
  assert.equal(res.body.added, true);
  res = response();
  await wishlistState(req, res);
  assert.equal(res.body.count, 1);
  assert.deepEqual(res.body.productIds, [String(id)]);
  res = response();
  await addToWishlist(req, res);
  assert.equal(res.body.added, false);
  res = response();
  await wishlistState(req, res);
  assert.equal(res.body.count, 0);
  res = response();
  await wishlistState({ session: {} }, res);
  assert.equal(res.body.loggedIn, false);
});
