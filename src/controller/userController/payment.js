const Address = require("../../models/address");
const Cart = require("../../models/cart");
const Order = require("../../models/order");
const ProductVariant = require("../../models/productVarients");
const User = require('../../models/user')
const Wallet = require('../../models/wallet')
const { calculateFinalPrice } = require("../../utils/offer");
const {validateCoupon} = require('../../utils/coupon')
const Coupon = require('../../models/coupon')
const Razorpay = require('razorpay')
const crypto = require('crypto')
const mongoose = require('mongoose');
const { SHIPPING_CHARGE, PAISE_PER_RUPEE } = require('../../config/constants');

const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET
})

const loadPayment = async (req, res) => {
  try {
    const user = req.session.user;
    if (!user || !user._id) {
      return res.status(401).send('User not authenticated');
    }

    const addresses = await Address.find({ userId: user._id });

    // Get cart with populated details
    const cart = await Cart.find({ userId: user._id })
      .populate({
        path: 'productId',
        populate: { path: 'category' }
      })
      .populate('variantId');

    if (!cart.length) {
      return res.status(400).send('Cart is empty');
    }

    const cartItemsWithOffers = await Promise.all(
      cart.map(async (item) => {
        const priceDetails = await calculateFinalPrice(
          item.productId,
          item.variantId
        );
        return {
          ...item.toObject(),
          originalPrice: priceDetails.originalPrice || 0,
          finalPrice: priceDetails.finalPrice || 0,
          discountAmount: priceDetails.discountAmount || 0,
          hasOffer: priceDetails.hasOffer || false
        };
      })
    );

    const subtotal = cartItemsWithOffers.reduce((total, item) => {
      const priceToUse = item.hasOffer ? item.finalPrice : (item.variantId?.price || 0);
      return total + (priceToUse * item.quantity);
    }, 0);

    const currentDate = new Date();
    const availableCoupons = await Coupon.aggregate([
      {
        $match: {
          isActive: true,
          userSpecific: { $ne: true },
          validUntil: { $gt: currentDate },
          validFrom: { $lt: currentDate },
          minimumPurchase: { $lte: subtotal }
        }
      },
      {
        $addFields: {
          userUsage: {
            $ifNull: [
              {
                $filter: {
                  input: { $ifNull: ['$usedBy', []] },
                  as: 'usage',
                  cond: { 
                    $eq: ['$$usage.userId', new mongoose.Types.ObjectId(user._id)]
                  }
                }
              },
              []
            ]
          }
        }
      },
      {
        $addFields: {
          userUseCount: {
            $sum: '$userUsage.useCount'
          }
        }
      },
      {
        $match: {
          $expr: {
            $lt: ['$userUseCount', { $ifNull: ['$userLimit', 1] }]
          }
        }
      }
    ]);

    const shippingCharge = SHIPPING_CHARGE;
    const finalTotal = subtotal + shippingCharge;
    const totalSavings = cartItemsWithOffers.reduce((savings, item) => 
      savings + (item.hasOffer ? (item.discountAmount * item.quantity) : 0)
    , 0);

    const processedCoupons = availableCoupons.map(coupon => ({
      ...coupon,
      remainingUses: (coupon.userLimit || 1) - (coupon.userUseCount || 0)
    }));

    res.render('user/payment', {
      user,
      address: addresses,
      cart: cartItemsWithOffers,
      shippingCharge,
      finalTotal,
      subtotal,
      totalSavings,
      hasOffers: cartItemsWithOffers.some(item => item.hasOffer),
      availableCoupons: processedCoupons
    });

  } catch (err) {
    console.error('Error loading payment page:', err);
    res.status(500).json({
      error: 'Error loading payment page',
      message: err.message
    });
  }
};

const placeOrderCod = async (req, res) => {
  try {
    const userId = req.session.user._id;
    const { paymentMethod, shippingAddress, couponCode } = req.body;
   
    const cart = await Cart.find({ userId })
      .populate({
        path: "productId",
        populate: { path: "category" },
      })
      .populate("variantId");

    if (!cart || cart.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Your cart is empty",
      });
    }

    const orderItems = await Promise.all(
      cart.map(async (cartItem) => {
        const variant = await ProductVariant.findById(cartItem.variantId);

        if (!variant || variant.isDeleted || !cartItem.productId || cartItem.productId.isDeleted || !cartItem.productId.category || cartItem.productId.category.isDeleted || String(variant.product) !== String(cartItem.productId._id) || variant.stock < cartItem.quantity) {
          throw new Error(
            `${cartItem.productId?.brandName || 'This product'} is unavailable or has insufficient stock`
          );
        }

        const priceDetails = await calculateFinalPrice(
          cartItem.productId,
          cartItem.variantId
        );
        const itemPrice = priceDetails.hasOffer
          ? priceDetails.finalPrice
          : cartItem.variantId.price;
        const totalItemPrice = itemPrice * cartItem.quantity;

        return {
          productId: cartItem.productId._id,
          variantId: cartItem.variantId._id,
          quantity: cartItem.quantity,
          price: itemPrice,
          totalPrice: totalItemPrice,
          originalPrice: priceDetails.originalPrice,
          discountAmount: priceDetails.hasOffer
            ? priceDetails.discountAmount
            : 0,
          hasOffer: priceDetails.hasOffer,
        };
      })
    );

    const subtotal = orderItems.reduce(
      (total, item) => total + item.totalPrice,
      0
    );
    const shippingCharge = SHIPPING_CHARGE;
    let finalTotal = subtotal + shippingCharge;

    let couponDiscount = 0;
    let appliedCoupon = null;

    if (couponCode) {
      try {
        const coupon = await validateCoupon(couponCode, userId, subtotal);

        couponDiscount =
          coupon.discountType === "percentage"
            ? (subtotal * coupon.discountAmount) / 100
            : coupon.discountAmount;

        if (coupon.maxDiscount && couponDiscount > coupon.maxDiscount) {
          couponDiscount = coupon.maxDiscount;
        }

        couponDiscount = Math.min(couponDiscount, subtotal);
        finalTotal -= couponDiscount;

        const userUsage = coupon.usedBy.find(
          (usage) => usage.userId.toString() === userId.toString()
        );

        if (userUsage) {
          await Coupon.updateOne(
            {
              _id: coupon._id,
              "usedBy.userId": userId,
            },
            {
              $inc: { "usedBy.$.useCount": 1 },
            }
          );
        } else {
          await Coupon.findByIdAndUpdate(coupon._id, {
            $push: {
              usedBy: {
                userId: userId,
                usedAt: new Date(),
                useCount: 1,
              },
            },
          });
        }

        appliedCoupon = coupon._id;
      } catch (error) {
        return res.status(400).json({ success: false, message: 'Coupon could not be applied. Please review your order.' });
      }
    }

    const order = new Order({
      userId,
      paymentMethod,
      shippingAddress,
      orderStatus: paymentMethod === "cod" ? "processing" : "pending",
      paymentStatus: paymentMethod === "cod" ? "pending" : "not-paid",
      items: orderItems,
      subtotal,
      shippingCharge,
      finalTotal,
      hasOffers: orderItems.some((item) => item.hasOffer),
      appliedCoupon,
      couponDiscount,
    });

    await order.save();

    for (const item of orderItems) {
      await ProductVariant.findByIdAndUpdate(item.variantId, {
        $inc: { stock: -item.quantity },
      });
    }

    await Cart.deleteMany({ userId });

    res.json({
      success: true,
      orderId: order._id,
    });
  } catch (error) {
    console.error("Order placement error:", error);
    res.status(500).json({
      success: false,
      message: error.message || "Failed to place order. Please try again.",
    });
  }
};

const orderConfirm = async (req, res) => {
  try {
    const orderId = req.params.id;
    const userId = req.session.user._id;

    const order = await Order.findOne({ _id: orderId, userId })
      .populate({
        path: "items.productId",
        select: "name category",
        populate: { path: "category" },
      })
      .populate('appliedCoupon')
      .lean();

    if (!order) {
      return res.status(404).render("error", {
        message: "Order not found",
      });
    }

    const deliveryDate = new Date(order.orderedAt);
    deliveryDate.setDate(deliveryDate.getDate() + 5);

    const formattedOrder = {
      _id: order._id,
      orderedAt: order.orderedAt,
      shippingAddress: order.shippingAddress,
      paymentMethod: order.paymentMethod,
      items: order.items.map((item) => ({
        product: {
          name: item.productId.name,
        },
        quantity: item.quantity,
        price: item.price,
        totalPrice: item.totalPrice,
        originalPrice: item.originalPrice,
        discountAmount: item.discountAmount,
        hasOffer: item.hasOffer,
      })),
      subtotal: order.subtotal,
      shippingCharge: order.shippingCharge,
      couponDiscount: order.appliedCoupon ? order.couponDiscount : 0,
      couponCode: order.appliedCoupon ? order.appliedCoupon.code : null,
      finalTotal: order.finalTotal,
      totalSavings: order.totalSavings,
      hasOffers: order.hasOffers,
      deliveryDate: deliveryDate,
      orderStatus: order.orderStatus,
      paymentStatus: order.paymentStatus
    };

    res.render("user/order-cod", {
      order: formattedOrder,
      user: req.session.user,
    });
  } catch (error) {
    console.error("Error loading order confirmation:", error);
    res.status(500).render("error", {
      message: "Failed to load order confirmation",
    });
  }
};

const placeOrderRazorPay = async (req, res) => {
  try {
      const userId = req.session.user._id;
      const { shippingAddress, couponCode } = req.body;

      const cart = await Cart.find({ userId })
          .populate({
              path: "productId",
              populate: { path: "category" },
          })
          .populate("variantId");

      if (!cart || cart.length === 0) {
          return res.status(400).json({
              success: false,
              message: "Your cart is empty"
          });
      }

      const orderItems = await Promise.all(
      cart.map(async (cartItem) => {
        const variant = await ProductVariant.findById(cartItem.variantId);

        if (!variant || variant.isDeleted || !cartItem.productId || cartItem.productId.isDeleted || !cartItem.productId.category || cartItem.productId.category.isDeleted || String(variant.product) !== String(cartItem.productId._id) || variant.stock < cartItem.quantity) {
          throw new Error(
            `${cartItem.productId?.brandName || 'This product'} is unavailable or has insufficient stock`
          );
        }

        const priceDetails = await calculateFinalPrice(
          cartItem.productId,
          cartItem.variantId
        );
        const itemPrice = priceDetails.hasOffer
          ? priceDetails.finalPrice
          : cartItem.variantId.price;
        const totalItemPrice = itemPrice * cartItem.quantity;

        return {
          productId: cartItem.productId._id,
          variantId: cartItem.variantId._id,
          quantity: cartItem.quantity,
          price: itemPrice,
          totalPrice: totalItemPrice,
          originalPrice: priceDetails.originalPrice,
          discountAmount: priceDetails.hasOffer
            ? priceDetails.discountAmount
            : 0,
          hasOffer: priceDetails.hasOffer,
        };
      })
    );

    const subtotal = orderItems.reduce(
      (total, item) => total + item.totalPrice,
      0
    );
    const shippingCharge = SHIPPING_CHARGE;
    let finalTotal = subtotal + shippingCharge;

    let couponDiscount = 0;
    let appliedCoupon = null;

    if (couponCode) {
      try {
        const coupon = await validateCoupon(couponCode, userId, subtotal);

        couponDiscount =
          coupon.discountType === "percentage"
            ? (subtotal * coupon.discountAmount) / 100
            : coupon.discountAmount;

        if (coupon.maxDiscount && couponDiscount > coupon.maxDiscount) {
          couponDiscount = coupon.maxDiscount;
        }

        couponDiscount = Math.min(couponDiscount, subtotal);
        finalTotal -= couponDiscount;

        const userUsage = coupon.usedBy.find(
          (usage) => usage.userId.toString() === userId.toString()
        );

        if (userUsage) {
          await Coupon.updateOne(
            {
              _id: coupon._id,
              "usedBy.userId": userId,
            },
            {
              $inc: { "usedBy.$.useCount": 1 },
            }
          );
        } else {
          await Coupon.findByIdAndUpdate(coupon._id, {
            $push: {
              usedBy: {
                userId: userId,
                usedAt: new Date(),
                useCount: 1,
              },
            },
          });
        }

        appliedCoupon = coupon._id;
      } catch (error) {
        return res.status(400).json({ success: false, message: 'Coupon could not be applied. Please review your order.' });
      }
    }

      const razorpayOrder = await razorpay.orders.create({
          amount: finalTotal * PAISE_PER_RUPEE,
          currency: 'INR',
          receipt: `order_${Date.now()}`,
          notes: {
              userId: userId.toString()
          }
      });

      const order = new Order({
          userId,
          paymentMethod: 'razorpay',
          shippingAddress,
          orderStatus: 'pending',
          paymentStatus: 'pending',
          items: orderItems,
          subtotal,
          shippingCharge,
          finalTotal,
          razorpayOrderId: razorpayOrder.id,
          paymentAttempts: [{
              razorpayOrderId: razorpayOrder.id,
              attemptedAt: new Date()
          }],
          appliedCoupon,
          couponDiscount,
          hasOffers: orderItems.some((item) => item.hasOffer)
      });

      await order.save();

      for (const item of orderItems) {
        await ProductVariant.findByIdAndUpdate(item.variantId, {
          $inc: { stock: -item.quantity },
        });
      }
  
      await Cart.deleteMany({ userId });

      res.json({
          success: true,
          key_id: process.env.RAZORPAY_KEY_ID,
          order: {
              id: razorpayOrder.id,
              amount: razorpayOrder.amount,
              currency: razorpayOrder.currency
          },
          orderId: order._id
      });

  } catch (error) {
      console.error('Create Razorpay order error:', error);
      res.status(500).json({
          success: false,
          message: 'Failed to create payment order'
      });
  }
};

const verifyPlaceOrderRazorPay = async (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, orderId, status } = req.body;
    const userId = req.session.user._id;
    const order = await Order.findOne({ _id: orderId, userId, paymentMethod: 'razorpay' });
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
    if (order.paymentRetryInProgress) return res.status(409).json({ success: false, message: 'A payment attempt is being prepared. Check My Orders.' });
    if (!razorpay_order_id || razorpay_order_id !== order.razorpayOrderId) {
      return res.status(409).json({ success: false, message: 'This payment attempt is no longer current.' });
    }
    if (order.paymentStatus === 'paid') return res.json({ success: true, orderId: order._id, status: 'success' });
    if (!['pending', 'failed'].includes(order.paymentStatus)) {
      return res.status(409).json({ success: false, message: 'This order cannot be paid.' });
    }
    if (!razorpay_payment_id) {
      return res.status(409).json({ success: false, message: 'Payment status is not confirmed. Check My Orders or contact support before retrying.' });
    }

    if (status !== 'failed') {
      const expected = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
        .update(order.razorpayOrderId + '|' + razorpay_payment_id).digest('hex');
      const actual = typeof razorpay_signature === 'string' ? razorpay_signature : '';
      const expectedBuffer = Buffer.from(expected, 'utf8');
      const actualBuffer = Buffer.from(actual, 'utf8');
      if (actualBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(actualBuffer, expectedBuffer)) {
        return res.status(400).json({ success: false, message: 'Payment signature could not be verified.' });
      }
    }

    const payment = await razorpay.payments.fetch(razorpay_payment_id);
    if (payment.order_id !== order.razorpayOrderId || payment.currency !== 'INR' || payment.amount !== Math.round(order.finalTotal * PAISE_PER_RUPEE)) {
      return res.status(409).json({ success: false, message: 'Payment does not match this order.' });
    }
    const isPaid = payment.status === 'captured';
    const isFailed = payment.status === 'failed';
    if (!isPaid && !isFailed) {
      return res.status(409).json({ success: false, message: 'Payment is not yet confirmed. Check My Orders before retrying.' });
    }
    if (isFailed && (order.paymentStatus === 'failed' || order.paymentHistory.some(entry => entry.status === 'failed' && entry.razorpayPaymentId === razorpay_payment_id))) {
      return res.json({ success: true, orderId: order._id, status: 'failed' });
    }
    // The initial order already reserved stock. Guard the transition so repeated
    // callbacks cannot deduct it again or move a paid order back to failed.
    const updated = await Order.findOneAndUpdate(
      { _id: order._id, userId, razorpayOrderId: order.razorpayOrderId, paymentRetryInProgress: { $ne: true }, paymentStatus: { $in: ['pending', 'failed'] } },
      { $set: { orderStatus: isPaid ? 'processing' : 'failed', paymentStatus: isPaid ? 'paid' : 'failed' },
        $push: { paymentHistory: { status: isPaid ? 'success' : 'failed', razorpayOrderId: order.razorpayOrderId,
          razorpayPaymentId: razorpay_payment_id, amount: payment.amount / PAISE_PER_RUPEE,
          error: isFailed ? (payment.error_description || 'Payment failed') : undefined, timestamp: new Date() } } },
      { new: true, runValidators: true }
    );
    if (!updated) {
      const current = await Order.findOne({ _id: order._id, userId });
      if (current && current.paymentStatus === 'paid') return res.json({ success: true, orderId: current._id, status: 'success' });
      return res.status(409).json({ success: false, message: 'Order status changed. Check My Orders.' });
    }
    return res.json({ success: true, orderId: updated._id, status: isPaid ? 'success' : 'failed' });
  } catch (error) {
    console.error('Verify Razorpay payment error:', error.message || error);
    return res.status(500).json({ success: false, message: 'Payment could not be confirmed. Check My Orders or contact support before retrying.' });
  }
};

const retryFailedPayment = async (req, res) => {
  let lockedOrder;
  try {
    const { orderId } = req.body;
    const userId = req.session.user._id;
    const order = await Order.findOne({ _id: orderId, userId, paymentMethod: 'razorpay' });
    if (!order) return res.status(404).json({ success: false, message: 'Order not found' });
    if (order.paymentStatus !== 'failed' || order.orderStatus !== 'failed') {
      return res.status(409).json({ success: false, message: 'Only failed orders can be retried.' });
    }
    // Check every known provider order before allowing a new payment attempt.
    const attemptIds = [...new Set([order.razorpayOrderId, ...order.paymentAttempts.map(attempt => attempt.razorpayOrderId)].filter(Boolean))];
    for (const id of attemptIds) {
      const result = await razorpay.orders.fetchPayments(id);
      if (!Array.isArray(result.items) || result.items.length === 0 || result.items.some(payment => payment.status !== 'failed')) {
        return res.status(409).json({ success: false, message: 'A previous payment is not confirmed as failed. Contact support before retrying.' });
      }
    }
    lockedOrder = await Order.findOneAndUpdate(
      { _id: orderId, userId, paymentStatus: 'failed', orderStatus: 'failed', razorpayOrderId: order.razorpayOrderId },
      { $set: { paymentStatus: 'pending', orderStatus: 'pending', paymentRetryInProgress: true } }, { new: true }
    );
    if (!lockedOrder) return res.status(409).json({ success: false, message: 'The order has changed. Refresh My Orders.' });
    const razorpayOrder = await razorpay.orders.create({
      amount: Math.round(order.finalTotal * PAISE_PER_RUPEE), currency: 'INR',
      receipt: 'retry_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex'),
      notes: { userId: userId.toString(), orderId: orderId.toString() }
    });
    const recorded = await Order.updateOne({ _id: orderId, userId, paymentStatus: 'pending' }, {
      $set: { razorpayOrderId: razorpayOrder.id, paymentRetryInProgress: false },
      $push: { paymentAttempts: { razorpayOrderId: razorpayOrder.id, attemptedAt: new Date() } }
    });
    if (recorded.matchedCount !== 1) throw new Error('Could not save the retry attempt');
    lockedOrder = null;
    return res.json({ success: true, key_id: process.env.RAZORPAY_KEY_ID,
      order: { id: razorpayOrder.id, amount: razorpayOrder.amount, currency: razorpayOrder.currency } });
  } catch (error) {
    // A timeout may mean the provider created an order. Leave its state pending
    // for reconciliation rather than enabling another potentially duplicate retry.
    console.error('Retry Razorpay payment error:', error.message || error);
    return res.status(500).json({ success: false, message: 'Could not confirm the retry. Check My Orders or contact support.' });
  }
};

const placeOrderWallet = async (req, res) => {
  try {
    const userId = req.session.user._id;
    const { shippingAddress, couponCode } = req.body;

    const user = await User.findById(userId);
    
    const cart = await Cart.find({ userId })
      .populate({
        path: "productId",
        populate: { path: "category" },
      })
      .populate("variantId");

    if (!cart || cart.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Your cart is empty",
      });
    }

    const orderItems = await Promise.all(
      cart.map(async (cartItem) => {
        const variant = await ProductVariant.findById(cartItem.variantId);

        if (!variant || variant.stock < cartItem.quantity) {
          throw new Error(
            `${cartItem.productId.name} is out of stock or has insufficient quantity`
          );
        }

        const priceDetails = await calculateFinalPrice(
          cartItem.productId,
          cartItem.variantId
        );
        const itemPrice = priceDetails.hasOffer
          ? priceDetails.finalPrice
          : cartItem.variantId.price;
        const totalItemPrice = itemPrice * cartItem.quantity;

        return {
          productId: cartItem.productId._id,
          variantId: cartItem.variantId._id,
          quantity: cartItem.quantity,
          price: itemPrice,
          totalPrice: totalItemPrice,
          originalPrice: priceDetails.originalPrice,
          discountAmount: priceDetails.hasOffer
            ? priceDetails.discountAmount
            : 0,
          hasOffer: priceDetails.hasOffer,
        };
      })
    );

    const subtotal = orderItems.reduce(
      (total, item) => total + item.totalPrice,
      0
    );
    const shippingCharge = SHIPPING_CHARGE;
    let finalTotal = subtotal + shippingCharge;

    let couponDiscount = 0;
    let appliedCoupon = null;

    if (couponCode) {
      try {
        const coupon = await validateCoupon(couponCode, userId, subtotal);

        couponDiscount =
          coupon.discountType === "percentage"
            ? (subtotal * coupon.discountAmount) / 100
            : coupon.discountAmount;

        if (coupon.maxDiscount && couponDiscount > coupon.maxDiscount) {
          couponDiscount = coupon.maxDiscount;
        }

        couponDiscount = Math.min(couponDiscount, subtotal);
        finalTotal -= couponDiscount;

        const userUsage = coupon.usedBy.find(
          (usage) => usage.userId.toString() === userId.toString()
        );

        if (userUsage) {
          await Coupon.updateOne(
            {
              _id: coupon._id,
              "usedBy.userId": userId,
            },
            {
              $inc: { "usedBy.$.useCount": 1 },
            }
          );
        } else {
          await Coupon.findByIdAndUpdate(coupon._id, {
            $push: {
              usedBy: {
                userId: userId,
                usedAt: new Date(),
                useCount: 1,
              },
            },
          });
        }

        appliedCoupon = coupon._id;
      } catch (error) {
        return res.status(400).json({ success: false, message: 'Coupon could not be applied. Please review your order.' });
      }
    }

    if (!user.walletBalance || user.walletBalance < finalTotal) {
      return res.status(400).json({
        success: false,
        message: "Insufficient wallet balance",
      });
    }

    const order = new Order({
      userId,
      paymentMethod: 'wallet',
      shippingAddress,
      orderStatus: 'processing',
      paymentStatus: 'paid',
      items: orderItems,
      subtotal,
      shippingCharge,
      finalTotal,
      hasOffers: orderItems.some((item) => item.hasOffer),
      appliedCoupon,
      couponDiscount,
    });

    await order.save();

    const transaction = new Wallet({
      userId,
      transactionId: `WD${Date.now()}`,
      type: 'debit',
      amount: finalTotal,
      status: 'success',
      orderId: order._id
    });
    await transaction.save();

    await User.findByIdAndUpdate(
      userId,
      { $inc: { walletBalance: -finalTotal } }
    );

    for (const item of orderItems) {
      await ProductVariant.findByIdAndUpdate(item.variantId, {
        $inc: { stock: -item.quantity },
      });
    }

    await Cart.deleteMany({ userId });

    res.json({
      success: true,
      orderId: order._id,
    });
  } catch (error) {
    console.error("Order placement error:", error);
    res.status(500).json({
      success: false,
      message: error.message || "Failed to place order. Please try again.",
    });
  }
};

module.exports = {
  loadPayment,
  placeOrderCod,
  orderConfirm,
  placeOrderRazorPay,
  verifyPlaceOrderRazorPay,
  retryFailedPayment,
  placeOrderWallet
};
