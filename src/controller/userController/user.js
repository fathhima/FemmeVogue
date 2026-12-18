const User = require("../../models/user");
const mongoose = require("mongoose");
const Otp = require("../../models/otp");
const { validateSignUpData } = require("../../utils/validation");
const bcrypt = require("bcrypt");
const { randomInt } = require("crypto");
const validator = require("validator");
const { hasLocalPassword } = require('../../utils/localPassword');
const nodemailer = require("nodemailer");
const products = require("../../models/products");
const categories = require("../../models/categories");
const productVariant = require('../../models/productVarients')
const { calculateFinalPrice, getApplicableOffers } = require('../../utils/offer')
const { BCRYPT_SALT_ROUNDS } = require('../../config/constants');
const { matchesPriceRanges, sortCatalog } = require('../../utils/catalog');
const OTP_EXPIRATION_MS = 60 * 1000;

let transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.EMAIL,
    pass: process.env.EMAIL_PASSWORD,
  },
});

const homePage = async (req, res) => {
  try {
    const user = req.session.user;

    const trendingProducts = await products.aggregate([
      {
        $lookup: {
          from: 'categories', 
          localField: 'category',
          foreignField: '_id',
          as: 'category'
        }
      },
      {
        $unwind: '$category'
      },
      {
        $match: {
          'category.name': { 
            $in: ['Salwars', 'Sarees', 'T-Shirt', 'Shirts', 'Jeans', 'tops'] 
          }
        }
      },
      {
        $lookup: {
          from: 'productvariants',
          localField: 'variants',
          foreignField: '_id',
          as: 'variants'
        }
      },
      {
        $limit: 8 
      }
    ]);
    
    // Optimize price calculation with bulk processing
    const processedProducts = await Promise.all(
      trendingProducts.map(async (product) => {
        const variant = product.variants[0]?.price;
        if (!variant) {
          return {
            ...product,
            finalPrice: 0,
            originalPrice: 0,
            hasOffer: false,
            discountAmount: 0
          };
        }

        // Single calculation method
        const priceInfo = await calculateFinalPrice(product, variant);
        return {
          ...product,
          ...priceInfo,
          image: product.image || [],
          category: {
            ...product.category,
            name: product.category?.name || 'Uncategorized'
          }
        };
      })
    );

    // Separate ethnic and western products after processing
    const trendingEthnic = processedProducts.filter(product => 
      ['Salwars', 'Sarees'].includes(product.category.name)
    ).slice(0, 4);

    const trendingWestern = processedProducts.filter(product => 
      ['T-Shirt', 'Shirts', 'Jeans', 'tops'].includes(product.category.name)
    ).slice(0, 4);

    res.render("user/index", { 
      user,
      trendingEthnic,
      trendingWestern 
    });
  } catch (err) {
    console.error(err);
    res.status(400).send("something went wrong");
  }
};

const loadLogin = async (req, res) => {
  try {
    res.render("user/login", { message: "" });
  } catch (err) {
    console.error(err);
    res.status(400).send("something went wrong");
  }
};

const login = async (req, res) => {
  try {
    const { emailId, password } = req.body;
    const user = await User.findOne({
      emailId: emailId,
    });
    if (!user) {
      return res
        .status(400)
        .render("user/login", { message: "invalid credentials" });
    }
    if(user.isBlocked){
      return res
        .status(400)
        .render("user/login", { message: "user is blocked" });
    }
    if (!user.isVerified) {
      return res
        .status(400)
        .render("user/login", { message: "account is not verified" });
    }
    const isPasswordValid = typeof password === 'string' && hasLocalPassword(user) && await bcrypt.compare(password, user.password);
    if (isPasswordValid) {
      req.session.user = user;
      res.redirect("/");
    } else {
      return res
        .status(400)
        .render("user/login", { message: "invalid credentials" });
    }
  } catch (err) {
    console.error(err);
    res.status(400).send("something went wrong");
  }
};

const loadRegister = async (req, res) => {
  try {
    res.render("user/signup", { message: "" });
  } catch (err) {
    console.error(err);
    res.send(400).send("something went wrong");
  }
};

const register = async (req, res) => {
  try {
    validateSignUpData(req);
    const { firstName, lastName, emailId, password } = req.body;
    const existingUser = await User.findOne({ emailId: emailId.trim().toLowerCase() });
    if (existingUser && (existingUser.isVerified || existingUser.isBlocked || !hasLocalPassword(existingUser) || !(await bcrypt.compare(password, existingUser.password)))) {
      return res.status(409).render("user/signup", { message: "An account with this email already exists. Please sign in." });
    }
    let user = existingUser;
    if (!user) {
      const passwordHash = await bcrypt.hash(password, BCRYPT_SALT_ROUNDS);
      user = new User({ firstName, lastName, emailId, password: passwordHash, isVerified: false });
      await user.save();
    }
    req.session.emailId = user.emailId;
    req.session.userId = user._id;
    try {
      await otp(user._id, user.emailId);
    } catch (error) {
      console.error('Verification email could not be sent:', error.code || error.message);
      return res.status(503).render('user/otp', { message: 'We could not send your verification code. Please try resending it.' });
    }
    return res.redirect("/otp");
  } catch (err) {
    if (err.code === 11000 && err.keyPattern?.emailId) {
      return res.status(409).render("user/signup", { message: "An account with this email already exists. Please sign in." });
    }
    console.log(err.message);
    res.status(400).send("something went wrong");
  }
};

const loadOtp = async (req, res) => {
  try {
    res.render("user/otp", { message: "" });
  } catch (err) {
    console.error(err);
    res.status(400).send("something went wrong");
  }
};

const otp = async (_id, emailId) => {
    const otp = `${randomInt(1000, 10000)}`;
    const mailOptions = {
      from: process.env.EMAIL,
      to: emailId,
      subject: "verify your email",
      html: `<p> Enter ${otp} to verify your email address </p>`,
    };
    const otpHash = await bcrypt.hash(otp, BCRYPT_SALT_ROUNDS);
    await Otp.findOneAndUpdate(
      { userId: _id, purpose: 'signup' },
      { otp: otpHash, purpose: 'signup', expiresAt: new Date(Date.now() + OTP_EXPIRATION_MS) },
      { upsert: true, runValidators: true }
    );
    await transporter.sendMail(mailOptions);
};

const verifyOtp = async (req, res) => {
  try {
    const { otp1, otp2, otp3, otp4 } = req.body;
    const otp = `${otp1}${otp2}${otp3}${otp4}`;

    const userId = req.session.userId;

    const checkOtp = await Otp.findOne({ userId: userId, purpose: 'signup' });
    if (!checkOtp || !checkOtp.expiresAt || checkOtp.expiresAt <= new Date()) {
      return res
        .status(400)
        .render("user/otp", { message: "Your code has expired. Please request a new one." });
    }
    const isMatch = await bcrypt.compare(otp, checkOtp.otp);
    if (!isMatch) {
      return res.status(400).render("user/otp", { message: "invalid otp" });
    }
    await User.findByIdAndUpdate(userId, { isVerified: true });
    await Otp.deleteOne({ userId: userId, purpose: 'signup' });
    const user = await User.findById(userId);
    if (!user) {
      throw new Error("user not found after verification");
    }
    req.session.user = user;
    req.session.userId = undefined;
    res.redirect("/");
  } catch (err) {
    console.error(err);
    res.status(400).render("user/otp", { message: "something went wrong" });
  }
};

const resendOtp = async (req, res) => {
  try {
    const userId = req.session.userId;
    const emailId = req.session.emailId;
    if (!userId || !emailId) {
      return res.render("user/otp", {
        message: "session expired, please sign up again",
      });
    }
    const user = await User.findOne({ emailId: emailId });
    if (!user) {
      return res.render("user/otp", { message: "user not found" });
    }
    if (user.isVerified) {
      return res.render("user/otp", { message: "user is already verified" });
    }

    await otp(userId, emailId);
    return res.render("user/otp", { message: "A new verification code has been sent." });
  } catch (err) {
    console.error('Verification email could not be sent:', err.code || err.message);
    return res
      .status(503)
      .render("user/otp", { message: "We could not send your verification code. Please try again later." });
  }
};

const loadForgotPassword = async (req, res) => {
  try {
    res.render("user/forgot-password", { message: "" });
  } catch (err) {
    console.error(err);
    return res.status(400).send("something wrong");
  }
};

const RESET_VERIFIED_MS = 10 * 60 * 1000;
const MAX_RESET_ATTEMPTS = 5;

const renderResetOtp = (res, flow, message, status = 200) =>
  res.status(status).render('user/reset-otp', { message, emailId: flow.emailId });

const sendResetOtp = async (flow) => {
  const code = String(randomInt(1000, 10000));
  const otpHash = await bcrypt.hash(code, BCRYPT_SALT_ROUNDS);
  await Otp.findOneAndUpdate(
    { userId: flow.userId, purpose: 'password-reset' },
    { otp: otpHash, purpose: 'password-reset', expiresAt: new Date(Date.now() + OTP_EXPIRATION_MS) },
    { upsert: true, runValidators: true }
  );
  await transporter.sendMail({
    from: process.env.EMAIL,
    to: flow.emailId,
    subject: 'Password reset code',
    html: `<p>Enter ${code} to reset your password.</p>`,
  });
};

const forgotPassword = async (req, res) => {
  try {
    const emailId = typeof req.body.emailId === 'string' ? req.body.emailId.trim().toLowerCase() : '';
    const user = await User.findOne({ emailId });
    if (!user) return res.status(400).render('user/forgot-password', { message: 'User not found.' });
    if (req.session.user && String(req.session.user._id) !== String(user._id)) {
      return res.status(403).render('user/forgot-password', { message: 'Use the email address associated with your account.' });
    }
    const flow = { userId: user._id, emailId: user.emailId, attempts: 0 };
    await sendResetOtp(flow);
    req.session.resetFlow = flow;
    return renderResetOtp(res, flow, '');
  } catch (err) {
    console.error('Password reset email could not be sent:', err.code || err.message);
    return res.status(503).render('user/forgot-password', { message: 'Could not send a reset code. Please try again later.' });
  }
};

const resetOtpVerify = async (req, res) => {
  const flow = req.session.resetFlow;
  try {
    if (flow.attempts >= MAX_RESET_ATTEMPTS) {
      return renderResetOtp(res, flow, 'Too many attempts. Start the password reset again.', 429);
    }
    const code = [req.body.otp1, req.body.otp2, req.body.otp3, req.body.otp4].join('');
    const record = await Otp.findOne({ userId: flow.userId, purpose: 'password-reset' });
    if (!record || !record.expiresAt || record.expiresAt <= new Date()) {
      return renderResetOtp(res, flow, 'Your code has expired. Please request a new one.', 400);
    }
    if (!/^\d{4}$/.test(code) || !(await bcrypt.compare(code, record.otp))) {
      flow.attempts += 1;
      return renderResetOtp(res, flow, 'Invalid code. Please try again.', 400);
    }
    const consumed = await Otp.findOneAndDelete({ _id: record._id, purpose: 'password-reset', expiresAt: { $gt: new Date() } });
    if (!consumed) return renderResetOtp(res, flow, 'This code has expired or was already used. Request a new one.', 400);
    flow.verifiedUntil = Date.now() + RESET_VERIFIED_MS;
    return res.render('user/reset-password', { message: '' });
  } catch (err) {
    console.error('Password reset verification failed:', err.code || err.message);
    return renderResetOtp(res, flow, 'Could not verify the code. Please try again.', 500);
  }
};

const resetOtpResend = async (req, res) => {
  const flow = req.session.resetFlow;
  try {
    if (flow.attempts >= MAX_RESET_ATTEMPTS) return renderResetOtp(res, flow, 'Too many attempts. Start the password reset again.', 429);
    delete flow.verifiedUntil;
    await sendResetOtp(flow);
    return renderResetOtp(res, flow, 'A new code has been sent.');
  } catch (err) {
    console.error('Password reset email could not be sent:', err.code || err.message);
    return renderResetOtp(res, flow, 'Could not send a new code. Please try again later.', 503);
  }
};

const hasVerifiedReset = (req) => {
  const flow = req.session.resetFlow;
  return flow && flow.verifiedUntil && Date.now() < flow.verifiedUntil;
};

const loadResetPassword = async (req, res) => {
  if (!hasVerifiedReset(req)) return res.redirect('/login/forgot-password');
  return res.render('user/reset-password', { message: '' });
};

const resetPassword = async (req, res) => {
  if (!hasVerifiedReset(req)) return res.redirect('/login/forgot-password');
  try {
    const { newPassword, confirmPassword } = req.body;
    if (typeof newPassword !== 'string' || !validator.isStrongPassword(newPassword) || newPassword !== confirmPassword) {
      return res.status(400).render('user/reset-password', { message: 'Enter matching strong passwords.' });
    }
    const hashedPassword = await bcrypt.hash(newPassword, BCRYPT_SALT_ROUNDS);
    const updated = await User.findByIdAndUpdate(req.session.resetFlow.userId, { password: hashedPassword });
    if (!updated) throw new Error('User not found');
    delete req.session.resetFlow;
    if (req.session.user) return res.redirect('/profile');
    return res.render('user/login', { message: 'Password successfully reset. Please log in.' });
  } catch (err) {
    console.error('Password reset failed:', err.code || err.message);
    return res.status(500).render('user/reset-password', { message: 'Could not reset your password. Please try again.' });
  }
};

const shop = async (req, res) => {
  try {
    const { search = '', category = '', brands = '', priceRange = '', sort = '' } = req.query;
    const pageSize = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 12, 1), 50);
    const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
    const query = { isDeleted: false };
    const split = value => typeof value === 'string' && value ? value.split(',').map(item => item.trim()).filter(Boolean) : [];
    if (typeof search === 'string' && search.trim()) {
      const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = new RegExp(escaped, 'i');
      const matchingCategories = await categories.find({ name: pattern }).select('_id').lean();
      query.$or = [{ brandName: pattern }, { category: { $in: matchingCategories.map(item => item._id) } }];
    }
    const categoryNames = split(category);
    if (categoryNames.length) {
      const selected = await categories.find({ name: { $in: categoryNames } }).select('_id').lean();
      query.category = { $in: selected.map(item => item._id) };
    }
    const selectedBrands = split(brands);
    if (selectedBrands.length) query.brandName = { $in: selectedBrands };

    // Variant prices and offers determine the displayed price, so price filtering
    // and sorting must happen before pagination, after those prices are calculated.
    const [items, Categories, Brands] = await Promise.all([
      products.find(query).populate('category', 'name').populate({ path: 'variants', match: { isDeleted: false }, select: 'price stock' }).lean(),
      categories.aggregate([
        { $match: { isDeleted: false } }, { $sort: { name: 1 } },
        { $lookup: { from: 'products', localField: '_id', foreignField: 'category', as: 'products' } },
        { $project: { name: 1, productCount: { $size: '$products' } } }
      ]),
      products.distinct('brandName', { isDeleted: false })
    ]);
    let processed = await Promise.all(items.filter(item => item.category).map(async item => {
      const variant = item.variants[0];
      const price = variant ? await calculateFinalPrice(item, variant) : { originalPrice: null, finalPrice: null, discountAmount: 0, hasOffer: false };
      return { ...item, ...price, image: item.image || [] };
    }));
    const ranges = split(priceRange);
    if (ranges.length) processed = processed.filter(item => matchesPriceRanges(item.finalPrice, ranges));
    sortCatalog(processed, sort);
    const totalCount = processed.length;
    const totalPages = Math.ceil(totalCount / pageSize);
    const currentPage = Math.min(page, Math.max(totalPages, 1));
    const Products = processed.slice((currentPage - 1) * pageSize, currentPage * pageSize);
    const pagination = { currentPage, totalPages, totalProducts: totalCount, hasNextPage: currentPage < totalPages, hasPrevPage: currentPage > 1 };
    if (req.xhr) return res.json({ success: true, Products, pagination, Categories });
    return res.render('user/shop', { Products, Categories, Brands: Brands.sort(), user: req.session.user, currentPage, totalPages, query: req.query });
  } catch (error) {
    console.error('Shop Controller Error:', error);
    if (req.xhr) return res.status(500).json({ success: false, error: 'An error occurred while fetching products' });
    return res.status(500).render('error', { message: 'An error occurred while loading the shop', error: process.env.NODE_ENV === 'development' ? error : {} });
  }
};

const wishlistState = async (req, res) => {
  if (!req.session.user?._id) return res.json({ loggedIn: false, productIds: [], count: 0 });
  try {
    const user = await User.findById(req.session.user._id)
      .select('wishlist').populate({ path: 'wishlist.product', match: { isDeleted: false }, select: '_id' }).lean();
    if (!user) return res.status(401).json({ message: 'Please log in again.' });
    const productIds = [...new Set(user.wishlist.filter(item => item.product).map(item => String(item.product._id)))];
    return res.json({ loggedIn: true, productIds, count: productIds.length });
  } catch (error) {
    console.error('Failed to load wishlist:', error.message);
    return res.status(500).json({ message: 'Could not load wishlist.' });
  }
};

const addToWishlist = async (req, res) => {
  if (!req.session.user?._id) return res.status(401).json({ success: false, message: 'Please log in first.' });
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ success: false, message: 'Invalid product.' });
  try {
    const productId = new mongoose.Types.ObjectId(req.params.id);
    if (!(await products.exists({ _id: productId, isDeleted: false }))) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }
    // One atomic update toggles by product ID, even when requests overlap.
    const list = { $ifNull: ['$wishlist', []] };
    const updated = await User.findOneAndUpdate({ _id: req.session.user._id }, [{
      $set: { wishlist: { $cond: [
        { $in: [productId, { $map: { input: list, as: 'item', in: '$$item.product' } }] },
        { $filter: { input: list, as: 'item', cond: { $ne: ['$$item.product', productId] } } },
        { $concatArrays: [list, [{ product: productId, addedAt: new Date() }]] }
      ] } }
    }], { new: true });
    if (!updated) return res.status(404).json({ success: false, message: 'User not found.' });
    const added = updated.wishlist.some(item => String(item.product) === String(productId));
    return res.json({ success: true, added, message: added ? 'Added to wishlist' : 'Removed from wishlist' });
  } catch (error) {
    console.error('Failed to update wishlist:', error.message);
    return res.status(500).json({ success: false, message: 'Failed to update wishlist.' });
  }
};

const detail = async (req, res) => {
  try {
    const user = req.session.user;
    const productId = req.params.id;

    const product = await products.findById(productId)
      .populate("category")
      .populate({
        path: "variants",
        match: { isDeleted: false }
      });

    if (!product) {
      return res.status(404).send("Product not found");
    }

    // Extract unique sizes and colors from active variants
    const uniqueSizes = [...new Set(product.variants.map(variant => variant.size))];
    const uniqueColors = [...new Set(product.variants.map(variant => variant.color))];

    // Find related products
    const related = await products.find({
      category: product.category._id,
      _id: { $ne: productId },
      isDeleted: false
    }).populate('category').populate({ path: 'variants', match: { isDeleted: false } }).limit(4).lean();
    const relatedProducts = await Promise.all(related.map(async (item) => {
      const variant = item.variants[0];
      return { ...item, ...(variant ? await calculateFinalPrice(item, variant) : { finalPrice: null }) };
    }));

    // Get applicable offers for the product
    const offers = await getApplicableOffers(product, product.category);

    // Calculate prices with offers for each variant
    const variantsWithOffers = await Promise.all(product.variants.map(async (variant) => {
      const priceDetails = await calculateFinalPrice(product, variant);
      return {
        ...variant.toObject(),
        originalPrice: priceDetails.originalPrice,
        finalPrice: priceDetails.finalPrice,
        discountAmount: priceDetails.discountAmount,
        hasOffer: priceDetails.hasOffer
      };
    }));

    res.render("user/product-detail", {
      Products: product,
      uniqueSizes,
      uniqueColors,
      variants: variantsWithOffers,
      offers,
      user,
      relatedProducts,
      category: product.category.name
    });
    
  } catch (err) {
    console.error(err);
    res.status(500).send("Something went wrong");
  }
};

const logout = async (req, res) => {
  try {
    req.session.destroy((err) => {
      if (err) {
        return res.status(400).send("something went wrong");
      }
      res.redirect("/");
    });
  } catch (err) {
    console.error(err);
    res.status(400).send("something went wrong");
  }
};

module.exports = {
  homePage,
  loadLogin,
  login,
  loadRegister,
  register,
  loadOtp,
  otp,
  verifyOtp,
  resendOtp,
  loadForgotPassword,
  forgotPassword,
  resetOtpVerify,
  resetOtpResend,
  loadResetPassword,
  resetPassword,
  shop,
  addToWishlist,
  wishlistState,
  detail,
  logout,
};
