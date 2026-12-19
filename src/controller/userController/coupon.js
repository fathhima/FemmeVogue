const Coupon = require("../../models/coupon");
const Cart = require('../../models/cart');
const { calculateFinalPrice } = require('../../utils/offer');
const { validateCoupon } = require('../../utils/coupon');

const availableCoupons = async (req, res) => {
  try {
    const currentDate = new Date();
    const coupons = await Coupon.aggregate([
      {
        $match: {
          isActive: true,
          userSpecific: { $ne: true },
          validUntil: { $gte: currentDate },
          validFrom: { $lte: currentDate },
          // $expr: { $gt: ["$usageLimit", "$usedCount"] },
        },
      },
    ]);

    res.json(coupons);
  } catch (error) {
    console.log(error);
    res.status(500).json({ message: "Error fetching coupons" });
  }
};

const applyCoupon = async (req, res) => {
  try {
    const userId = req.session.user._id;
    const { couponCode } = req.body;
    const items = await Cart.find({ userId }).populate({ path: 'productId', populate: { path: 'category' } }).populate('variantId');
    if (!items.length || items.some(item => !item.productId || !item.variantId)) return res.status(400).json({ message: 'Your cart is unavailable or empty.' });
    const prices = await Promise.all(items.map(item => calculateFinalPrice(item.productId, item.variantId)));
    const cartTotal = items.reduce((total, item, index) => total + prices[index].finalPrice * item.quantity, 0);
    let coupon;
    try { coupon = await validateCoupon(couponCode, userId, cartTotal); }
    catch (error) { return res.status(400).json({ message: error.message }); }
    let discountAmount =
      coupon.discountType === "percentage"
        ? (cartTotal * coupon.discountAmount) / 100
        : coupon.discountAmount;

    if (coupon.maxDiscount && discountAmount > coupon.maxDiscount) {
      discountAmount = coupon.maxDiscount;
    }
    discountAmount = Math.min(discountAmount, cartTotal);

    res.json({
      success: true,
      couponDetails: {
        code: coupon.name,
        discountAmount,
        discountType: coupon.discountType,
        userSpecific: coupon.userSpecific,
      },
    });
  } catch (error) {
    console.log(error);
    res.status(500).json({ message: "Error validating coupon" });
  }
};

const removeCoupon = async (req, res) => {
  try {
    const { couponCode } = req.body;

    if (!couponCode) {
      return res.status(400).json({ message: "Coupon code is required" });
    }

    
    const coupon = await Coupon.findOne({
      name: couponCode.toUpperCase(),
      isActive: true,
    });

    if (!coupon) {
      return res
        .status(400)
        .json({ message: "Coupon not found or already inactive" });
    }

    res.json({ success: true, message: "Coupon removed successfully" });
  } catch (err) {
    console.error("Error removing coupon:", err);
    res.status(500).json({ message: "Error removing coupon" });
  }
};

module.exports = {
  availableCoupons,
  applyCoupon,
  removeCoupon,
};
