const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

process.env.RAZORPAY_KEY_ID = 'rzp_test_example';
process.env.RAZORPAY_KEY_SECRET = 'test-secret';

const razorpayModule = require.resolve('razorpay');
require(razorpayModule);
let providerPayment;
let providerPayments = [];
require.cache[razorpayModule].exports = function MockRazorpay() {
  this.payments = { fetch: async () => providerPayment };
  this.orders = {
    fetchPayments: async () => ({ items: providerPayments }),
    create: async () => ({ id: 'order_retry', amount: 10000, currency: 'INR' }),
  };
};

const Order = require('../src/models/order');
const { verifyPlaceOrderRazorPay, retryFailedPayment } = require('../src/controller/userController/payment');

const response = () => ({
  statusCode: 200,
  status(code) { this.statusCode = code; return this; },
  json(data) { this.body = data; return this; },
});
const request = body => ({ body, session: { user: { _id: 'user1' } } });

test('failure and retry use provider status and prevent duplicate completion', async () => {
  const order = {
    _id: 'local1', userId: 'user1', paymentMethod: 'razorpay', razorpayOrderId: 'order_original',
    paymentStatus: 'pending', orderStatus: 'pending', finalTotal: 100,
    paymentAttempts: [{ razorpayOrderId: 'order_original' }], paymentHistory: [],
  };
  let transitions = 0;
  Order.findOne = async query => query._id === order._id && query.userId === order.userId ? order : null;
  Order.findOneAndUpdate = async (query, update) => {
    if (query.razorpayOrderId !== order.razorpayOrderId) return null;
    if (Array.isArray(query.paymentStatus?.$in) && !query.paymentStatus.$in.includes(order.paymentStatus)) return null;
    if (typeof query.paymentStatus === 'string' && query.paymentStatus !== order.paymentStatus) return null;
    if (query.orderStatus && query.orderStatus !== order.orderStatus) return null;
    Object.assign(order, update.$set);
    if (update.$push?.paymentHistory) { order.paymentHistory.push(update.$push.paymentHistory); transitions++; }
    return order;
  };
  Order.updateOne = async (query, update) => {
    Object.assign(order, update.$set);
    order.paymentAttempts.push(update.$push.paymentAttempts);
    return { matchedCount: 1 };
  };

  providerPayment = { order_id: 'order_original', status: 'failed', amount: 10000, currency: 'INR' };
  const failedRequest = request({ orderId: 'local1', razorpay_order_id: 'order_original', razorpay_payment_id: 'pay1', status: 'failed' });
  let res = response();
  providerPayment.status = 'authorized';
  await verifyPlaceOrderRazorPay(failedRequest, res);
  assert.equal(res.statusCode, 409);
  assert.equal(order.paymentStatus, 'pending');
  providerPayment.status = 'failed';
  res = response();
  await verifyPlaceOrderRazorPay(failedRequest, res);
  assert.equal(res.body.status, 'failed');
  assert.equal(order.paymentStatus, 'failed');
  assert.equal(order.orderStatus, 'failed');
  res = response();
  await verifyPlaceOrderRazorPay(failedRequest, res);
  assert.equal(transitions, 1);

  providerPayments = [{ status: 'captured' }];
  res = response();
  await retryFailedPayment(request({ orderId: 'local1' }), res);
  assert.equal(res.statusCode, 409);
  assert.equal(order.paymentStatus, 'failed');

  providerPayments = [{ status: 'failed' }];
  res = response();
  await retryFailedPayment(request({ orderId: 'local1' }), res);
  assert.equal(res.body.order.id, 'order_retry');
  assert.equal(order.paymentStatus, 'pending');
  assert.equal(order.razorpayOrderId, 'order_retry');

  providerPayment = { order_id: 'order_retry', status: 'captured', amount: 10000, currency: 'INR' };
  const signature = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET).update('order_retry|pay2').digest('hex');
  const successRequest = request({ orderId: 'local1', razorpay_order_id: 'order_retry', razorpay_payment_id: 'pay2', razorpay_signature: signature });
  res = response();
  await verifyPlaceOrderRazorPay(successRequest, res);
  assert.equal(res.body.status, 'success');
  assert.equal(order.paymentStatus, 'paid');
  assert.equal(order.orderStatus, 'processing');
  res = response();
  await verifyPlaceOrderRazorPay(successRequest, res);
  assert.equal(transitions, 2);

  res = response();
  await verifyPlaceOrderRazorPay(request({ ...successRequest.body, orderId: 'other' }), res);
  assert.equal(res.statusCode, 404);
});
