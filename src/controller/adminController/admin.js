const path = require("path");
const bcrypt = require("bcrypt");
const Admin = require("../../models/admin");
const User = require("../../models/user");
const Category = require("../../models/categories");
const Products = require("../../models/products");
const productVariant = require("../../models/productVarients");
const Color = require('../../models/color');
const { initializeColors } = require('./colors');
const { normalizeColorName } = require('../../utils/colors');
const Orders = require("../../models/order");
const Wallet = require('../../models/wallet')
const { validateSignUpData } = require("../../utils/validation");
const { allowedOrderStatuses, allowedItemStatuses } = require('../../utils/orderStatus');

const loadLogin = async (req, res) => {
  res.render("admin/login");
};

const login = async (req, res) => {
  try {
    const { emailId, password } = req.body;
    const admin = await Admin.findOne({ emailId: emailId });
    if (!admin) {
      throw new Error("invalid credentials");
    }
    const isPasswordValid = await bcrypt.compare(password, admin.password);
    if (isPasswordValid) {
      req.session.admin = admin;
      res.redirect("/admin/dashboard");
    } else {
      throw new Error("invalid credentials");
    }
  } catch (err) {
    res.status(400).send("something went wrong");
  }
};

const loadDashboard = async (req, res) => {
  res.render("admin/index");
};

const users = async (req, res) => {
  try {
    const users = await User.find({ isVerified: true });
    res.render("admin/users", { users: users });
  } catch (err) {
    res.status(400).send("something went wrong");
  }
};

const usersBlock = async (req, res) => {
  const userId = req.params.userId;
  try {
    const user = await User.findByIdAndUpdate(userId, { isBlocked: true });
    if (!user) {
      throw new Error("user does not exist");
    }
    res.send({ success: true });
  } catch (err) {
    res.status(400).send("something went wrong");
  }
};

const usersUnblock = async (req, res) => {
  const userId = req.params.userId;
  try {
    const user = await User.findByIdAndUpdate(userId, { isBlocked: false });
    if (!user) {
      throw new Error("user does not exist");
    }
    res.send({ success: true });
  } catch (err) {
    res.status(400).send("something went wrong");
  }
};

const categories = async (req, res) => {
  try {
    const categories = await Category.find({});
    res.render("admin/categories", { categories: categories });
  } catch (err) {
    res.status(400).send("something went wrong");
  }
};

const categoriesAdd = async (req, res) => {
  const categoryName = req.body.name;
  try {
    const existingCategory = await Category.findOne({ name: categoryName });
    if (existingCategory) {
      return res
        .status(400)
        .json({ success: false, message: "Category already exists" });
    }
    const category = new Category({
      name: categoryName,
    });
    await category.save();
    if (!category) {
      return res
        .status(400)
        .json({ success: false, message: "category not found" });
    }
    res.json({ success: true });
  } catch (err) {
    console.log(err);
    res.status(400).send("something went wrong");
  }
};

const categoriesEdit = async (req, res) => {
  const categoryId = req.params.categoryId;
  const categoryName = req.body.name;
  try {
    const existingCategory = await Category.findOne({ name: categoryName });
    if (existingCategory) {
      return res
        .status(400)
        .json({ success: false, message: "category already exists" });
    }
    const category = await Category.findByIdAndUpdate(categoryId, {
      name: categoryName,
    });
    if (!category) {
      return res
        .status(400)
        .json({ success: false, message: "category not found" });
    }
    res.json({ success: true });
  } catch (err) {
    res.status(400).send("something went wrong");
  }
};

const listUnlist = async (req, res) => {
  const categoryId = req.params.categoryId;
  try {
    const category = await Category.findById(categoryId);
    if (!category) {
      return res
        .status(404)
        .json({ success: false, message: "Category not found" });
    }

    category.isDeleted = !category.isDeleted;
    await category.save();

    res.json({
      success: true,
      message: `Category ${
        category.isDeleted ? "Unlisted" : "Listed"
      } successfully`,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Something went wrong" });
  }
};

const products = async (req, res) => {
  try {
    await initializeColors();
    const page = parseInt(req.query.page) || 1
    const limit = 4
    const skip = (page - 1) * limit

    const totalProducts = await Products.countDocuments();
    const totalPages = Math.ceil(totalProducts / limit);

    const products = await Products.find()
      .populate("category")
      .populate({
        path: "variants",
        match: { isDeleted: false },
      }).skip(skip).limit(limit).sort({createdAt: -1})

    const [categories, colors] = await Promise.all([Category.find({}), Color.find().sort({ name: 1 }).lean()]);

    const productsWithVariants = await Promise.all(
      products.map(async (product) => {
        const variants = await productVariant.find({
          product: product._id,
          isDeleted: false,
        });
        return { ...product.toObject(), variants };
      })
    );
    res.render("admin/products", {
      categories,
      colors,
      products: productsWithVariants,
      currentPage: page,
      limit,
      totalPages: totalPages,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
      nextPage: page + 1,
      prevPage: page - 1,
    });
  } catch (err) {
    console.error(err);
    res.status(400).send("something went wrong");
  }
};

const { parseProductVariants, mergeColorImages } = require('../../utils/productVariants');

async function validateNewVariantColors(variants) {
  const newVariants = variants.filter(v => !v._id);
  const keys = newVariants.map(v => normalizeColorName(v.color).key);
  const colors = await Color.find({ key: { $in: keys }, isArchived: false }).lean();
  const byKey = new Map(colors.map(color => [color.key, color.name]));
  for (const variant of newVariants) {
    const name = byKey.get(normalizeColorName(variant.color).key);
    if (!name) throw new Error(`Color ${variant.color} is unavailable. Add or restore it before using it.`);
    variant.color = name;
  }
}

async function removeUploadedFiles(req) {
  await require('../../middlewares/productImages').cleanupUploads(req);
}
const { imagePathForFile } = require('../../config/productImages');

const productsAdd = async (req, res) => {
  let session;
  try {
    const { brandName, description, category } = req.body;
    const variants = parseProductVariants(req.body.variants);
    if (variants.some(v => v._id)) throw new Error('New products cannot use existing variants.');
    await initializeColors();
    await validateNewVariantColors(variants);
    if (!brandName?.trim() || !description?.trim() || !category || !await Category.exists({ _id: category })) throw new Error('Enter valid product details and category.');
    const colorImages = mergeColorImages(req, [], variants, new Set(variants.map(v => v.color.toLowerCase())));
    const images = ['image1', 'image2', 'image3'].map(key => req.files?.[key]?.[0]).filter(Boolean).map(imagePathForFile);
    if (!images.length) images.push(...colorImages[0].images.slice(0, 3));
    session = await Products.db.startSession();
    let createdProduct;
    await session.withTransaction(async () => {
      [createdProduct] = await Products.create([{ brandName, description, category, image: images, colorImages }], { session });
      const savedVariants = await productVariant.insertMany(variants.map(({ _id, ...v }) => ({ ...v, product: createdProduct._id })), { session });
      createdProduct.variants = savedVariants.map(v => v._id);
      await createdProduct.save({ session });
    });
    return res.status(201).json({ success: true, message: 'Product added successfully', product: createdProduct });
  } catch (error) {
    // A commit with an unknown outcome may already reference these images.
    if (!error.hasErrorLabel?.('UnknownTransactionCommitResult')) await removeUploadedFiles(req);
    else console.error('Retaining uploaded images because product transaction outcome is unknown');
    console.error('Error adding product:', error.message);
    return res.status(400).json({ success: false, message: error.message || 'Failed to add product.' });
  } finally { if (session) await session.endSession(); }
};

const productsUpdate = async (req, res) => {
  let session;
  try {
    const product = await Products.findById(req.params.productId);
    if (!product) { await removeUploadedFiles(req); return res.status(404).json({ success: false, message: 'Product not found.' }); }
    const variants = parseProductVariants(req.body.variants);
    if (!req.body.brandName?.trim() || !req.body.description?.trim() || !await Category.exists({ _id: req.body.category })) throw new Error('Enter valid product details and category.');
    const current = await productVariant.find({ product: product._id, isDeleted: false });
    const byId = new Map(current.map(v => [String(v._id), v]));
    for (const v of variants) if (v._id) {
      const old = byId.get(String(v._id));
      if (!old) throw new Error('A variant does not belong to this product. Refresh and try again.');
      if (old.size.toUpperCase() !== v.size || old.color.toLowerCase() !== v.color.toLowerCase()) throw new Error('To change a variant size or color, remove it and add a new variant.');
    }
    await initializeColors();
    await validateNewVariantColors(variants);
    const currentColors = new Set(current.map(v => v.color.toLowerCase()));
    const newColors = new Set(variants.map(v => v.color.toLowerCase()).filter(c => !currentColors.has(c)));
    const colorImages = mergeColorImages(req, product.colorImages, variants, newColors);
    session = await Products.db.startSession();
    await session.withTransaction(async () => {
      const ids = [];
      for (const v of variants) {
        if (v._id) {
          await productVariant.updateOne({ _id: v._id, product: product._id }, { $set: { price: v.price, stock: v.stock } }, { runValidators: true, session });
          ids.push(v._id);
        } else {
          const [created] = await productVariant.create([{ product: product._id, size: v.size, color: v.color, price: v.price, stock: v.stock }], { session });
          ids.push(created._id);
        }
      }
      await productVariant.updateMany({ product: product._id, _id: { $nin: ids }, isDeleted: false }, { $set: { isDeleted: true } }, { session });
      const images = [...product.image];
      ['image1', 'image2', 'image3'].forEach((key, i) => { if (req.files?.[key]?.[0]) images[i] = imagePathForFile(req.files[key][0]); });
      product.set({ brandName: req.body.brandName, description: req.body.description, category: req.body.category, variants: ids, image: images, colorImages });
      await product.save({ session });
    });
    return res.json({ success: true, message: 'Product updated successfully', product });
  } catch (error) {
    console.error('Error updating product:', error.message);
    if (!error.hasErrorLabel?.('UnknownTransactionCommitResult')) await removeUploadedFiles(req);
    else console.error('Retaining uploaded images because product transaction outcome is unknown');
    return res.status(400).json({ success: false, message: error.message || 'Failed to update product.' });
  } finally { if (session) await session.endSession(); }
};

const productListUnlist = async (req, res) => {
  const productId = req.params.productId;
  const { isDeleted } = req.body;
  try {
    const product = await Products.findById(productId);
    if (!product) {
      return res
        .status(404)
        .json({ success: false, message: "Product not found" });
    }

    product.isDeleted = isDeleted;
    await product.save();

    res.json({
      success: true,
      message: `Product ${
        product.isDeleted ? "Unlisted" : "Listed"
      } successfully`,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: "Something went wrong" });
  }
};

const loadOrders = async (req, res) => {
  const page = parseInt(req.query.page) || 1
  const limit = 4
  const skip = (page - 1) * limit

  const totalOrders = await Orders.countDocuments();
  const totalPages = Math.ceil(totalOrders / limit);

  const orders = await Orders.find({}).skip(skip).limit(limit).sort({createdAt: -1})
  res.render("admin/orders", { 
      orders: orders,
      currentPage: page,
      limit,
      totalPages: totalPages,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
      nextPage: page + 1,
      prevPage: page - 1,
      allowedOrderStatuses,
   });
};

const filterOrders = async (req, res) => {
  try {
      const filter = req.query.status || 'all';
      let query = {};

      switch (filter) {
          case 'pending':
              query.orderStatus = 'pending';
              break;
          case 'processing':
              query.orderStatus = 'processing';
              break;
          case 'shipped':
              query.orderStatus = 'shipped';
              break;
          case 'delivered':
              query.orderStatus = 'delivered';
              break;
          case 'cancelled':
              query.orderStatus = 'cancelled';
              break;
          case 'failed':
              query.orderStatus = 'failed';
              break;
      }

      const orders = await Orders.find(query).sort({ createdAt: -1 }).lean();
      orders.forEach(order => { order.allowedStatuses = allowedOrderStatuses(order); });
      res.status(200).json({
          success: true,
          orders
      });
  } catch (error) {
    console.log(error)
      res.status(500).json({
          success: false,
          message: 'Error fetching coupons'
      });
  }
};

const orderDetails = async (req, res) => {
  try {
    const order = await Orders.findById(req.params.id)
      .populate("userId", "firstName emailId")
      .populate("items.productId")
      .populate("items.variantId");

    if (!order) {
      return res.status(404).json({ error: "Order not found" });
    }

    const data = order.toObject();
    data.items.forEach(item => { item.allowedStatuses = allowedItemStatuses(data, item); });
    res.json(data);
  } catch (error) {
    console.error("Get order details error:", error);
    res.status(500).json({ error: "Failed to fetch order details" });
  }
};

const orderStatus = async (req, res) => {
  let session;
  try {
    const { id } = req.params;
    const { status } = req.body;
    const order = await Orders.findById(id);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (!allowedOrderStatuses(order).includes(status)) {
      return res.status(400).json({ error: 'This status change is not allowed for the current payment and order status.' });
    }
    const filter = { _id: id, orderStatus: order.orderStatus, paymentStatus: order.paymentStatus, __v: order.__v };
    const set = { orderStatus: status };
    if (status === 'delivered' && order.paymentMethod === 'cod') set.paymentStatus = 'completed';
    if (status === 'cancelled') {
      session = await Orders.db.startSession();
      await session.withTransaction(async () => {
        const result = await Orders.updateOne(filter, { $set: { ...set, paymentStatus: 'cancelled', 'items.$[item].status': 'cancelled', 'items.$[item].cancelled': true }, $inc: { __v: 1 } },
          { session, arrayFilters: [{ 'item.cancelled': { $ne: true }, 'item.status': { $ne: 'cancelled' } }] });
        if (result.modifiedCount !== 1) throw new Error('Order changed. Refresh and try again.');
        for (const item of order.items) {
          if (!item.cancelled && item.status !== 'cancelled') {
            const stock = await productVariant.updateOne({ _id: item.variantId }, { $inc: { stock: item.quantity } }, { session });
            if (stock.matchedCount !== 1) throw new Error('A product variant could not be found.');
          }
        }
      });
    } else {
      const result = await Orders.updateOne(filter, { $set: { ...set, 'items.$[item].status': status }, $inc: { __v: 1 } },
        { arrayFilters: [{ 'item.cancelled': { $ne: true }, 'item.status': { $ne: 'cancelled' } }], runValidators: true });
      if (result.modifiedCount !== 1) return res.status(409).json({ error: 'Order changed. Refresh and try again.' });
    }
    return res.json({ message: 'Order status updated successfully' });
  } catch (error) {
    console.error('Update order status error:', error);
    return res.status(500).json({ error: 'Failed to update order status.' });
  } finally {
    if (session) await session.endSession();
  }
};

const productCancel = async (req, res) => {
  let session;
  try {
    session = await Orders.db.startSession();
    await session.withTransaction(async () => {
      const order = await Orders.findById(req.params.orderId).session(session);
      if (!order) throw Object.assign(new Error('Order not found'), { statusCode: 404 });
      const item = order.items.id(req.params.itemId);
      if (!item) throw Object.assign(new Error('Order item not found'), { statusCode: 404 });
      if (order.paymentMethod !== 'cod' || !['pending', 'processing'].includes(order.orderStatus) || item.cancelled || !['pending', 'processing'].includes(item.status)) {
        throw Object.assign(new Error('This item cannot be cancelled here.'), { statusCode: 400 });
      }
      if (order.appliedCoupon) {
        throw Object.assign(new Error('Items in a coupon order cannot be cancelled individually.'), { statusCode: 400 });
      }
      const stock = await productVariant.updateOne({ _id: item.variantId }, { $inc: { stock: item.quantity } }, { session });
      if (stock.matchedCount !== 1) throw new Error('Product variant not found');
      item.cancelled = true;
      item.status = 'cancelled';
      const remaining = order.items.filter(entry => !entry.cancelled && entry.status !== 'cancelled');
      order.subtotal = remaining.reduce((total, entry) => total + entry.price * entry.quantity, 0);
      order.couponDiscount = Math.min(order.couponDiscount || 0, order.subtotal);
      if (!remaining.length) {
        order.orderStatus = 'cancelled';
        order.paymentStatus = 'cancelled';
        order.shippingCharge = 0;
      }
      order.finalTotal = order.subtotal - order.couponDiscount + order.shippingCharge;
      await order.save({ session });
    });
    return res.json({ success: true, message: 'Order item cancelled successfully' });
  } catch (error) {
    console.error('Cancel item error:', error);
    return res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Failed to cancel order item' });
  } finally {
    if (session) await session.endSession();
  }
};

const productStatus = async (req, res) => {
  try {
    const { orderId, itemId } = req.params;
    const { status } = req.body;
    const order = await Orders.findById(orderId);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    const item = order.items.id(itemId);
    if (!item) return res.status(404).json({ error: 'Order item not found' });
    if (!allowedItemStatuses(order, item).includes(status)) {
      return res.status(400).json({ error: 'This item status change is not allowed.' });
    }
    const active = order.items.filter(entry => !entry.cancelled && entry.status !== 'cancelled');
    const allSame = active.every(entry => String(entry._id) === String(item._id) ? true : entry.status === status);
    const set = { 'items.$[item].status': status };
    if (allSame && allowedOrderStatuses(order).includes(status)) {
      set.orderStatus = status;
      if (status === 'delivered' && order.paymentMethod === 'cod') set.paymentStatus = 'completed';
    }
    const result = await Orders.updateOne(
      { _id: orderId, __v: order.__v, orderStatus: order.orderStatus, paymentStatus: order.paymentStatus,
        items: { $elemMatch: { _id: item._id, status: item.status, cancelled: { $ne: true } } } },
      { $set: set, $inc: { __v: 1 } },
      { arrayFilters: [{ 'item._id': item._id, 'item.status': item.status, 'item.cancelled': { $ne: true } }], runValidators: true }
    );
    if (result.modifiedCount !== 1) return res.status(409).json({ error: 'Order changed. Refresh and try again.' });
    return res.json({ message: 'Item status updated successfully' });
  } catch (error) {
    console.error('Update item status error:', error);
    return res.status(500).json({ error: 'Failed to update item status' });
  }
};

const returnDetails = async (req, res) => {
  try {
    const {id} = req.params
    const order = await Orders.findById(id).populate("items.productId");

    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }

    res.json({ order });
  } catch (error) {
    res.status(500).json({ message: "Error fetching return details" });
  }
};

const returnApprove = async (req, res) => {
  try {
    const {id,productId} = req.params
    const order = await Orders.findById(id).populate("items.variantId");

    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }

    let refundAmount = 0;
    if (productId) {
      const product = order.items.find(item => item._id.toString() === productId);
      if (product?.returnRequest?.status === 'pending') {
        refundAmount = product.price * product.quantity;
        
        if (order.paymentMethod === "wallet" || order.paymentMethod === "razorpay" || order.paymentMethod === "cod") {
          await User.findByIdAndUpdate(order.userId, {
            $inc: { walletBalance: refundAmount },
          });

          const walletTransaction = new Wallet({
            userId: order.userId,
            transactionId: `WL${Date.now()}`,
            type: "refund",
            amount: refundAmount,
            status: "success",
            orderId: order._id,
            description: `Refund for product in order ${order._id}`,
          });
          await walletTransaction.save();
        }
      }
    } else {
      order.items.forEach((item) => {
        if (item.returnRequest?.status === 'pending') {
          refundAmount += item.price * item.quantity;
        }
      });

      if (refundAmount > 0 && (order.paymentMethod === "wallet" || order.paymentMethod === "razorpay" || order.paymentMethod === "cod")) {
        await User.findByIdAndUpdate(order.userId, {
          $inc: { walletBalance: refundAmount },});

        const walletTransaction = new Wallet({
          userId: order.userId,
          transactionId: `WL${Date.now()}`,
          type: "refund",
          amount: refundAmount,
          status: "success",
          orderId: order._id,
          description: `Refund for complete order ${order._id}`,
        });
        await walletTransaction.save();
      }
    }

    if (productId) {
      order.items = order.items.map(item => {
        if (item._id.toString() === productId && item.returnRequest?.status === 'pending') {
          return {
            ...item,
            returnRequest: {
              ...item.returnRequest,
              status: 'approved',
              processedAt: new Date()
            },
            status: 'Return_Approved'
          };
        }
        return item;
      });

      const allProductsApproved = order.items.every(
        item => item.status === 'Return_Approved'
      );
      const isOnlyProduct = order.items.length === 1;

      if (isOnlyProduct || allProductsApproved) {
        order.orderStatus = 'Return_Approved';
        order.returnStatus = 'approved';
      } else {
        order.orderStatus = 'pending';
        order.returnStatus = 'partial_approved';
      }
    } else {
      order.orderStatus = 'Return_Approved';
      order.returnStatus = 'approved';
      
      order.items.forEach((item) => {
        if (item.returnRequest?.status === 'pending') {
          item.returnRequest.status = 'approved';
          item.returnRequest.processedAt = new Date();
          item.status = 'Return_Approved';
        }
      });
    }

    order.returnProcessedAt = new Date();

    for (const item of order.items) {
      if (
        item.variantId && 
        item.returnRequest?.status === 'approved' && 
        (!productId || item._id.toString() === productId)
      ) {
        item.variantId.stock += item.quantity;
        await item.variantId.save();
      }
    }

    await order.save();

    res.json({ 
      message: "Return request approved successfully",
      refundAmount
    });
  } catch (error) {
    console.log(error);
    res.status(500).json({ message: "Error approving return request" });
  }
};

const returnReject = async (req, res) => {
  try {
    const order = await Orders.findById(req.params.id);

    if (!order) {
      return res.status(404).json({ message: "Order not found" });
    }

    if (order.returnStatus === "pending") {
      order.returnStatus = "rejected";
      order.returnProcessedAt = new Date();
      order.orderStatus = "Return_Rejected";

      order.items.forEach((item) => {
        if (item.returnRequest.status === "pending") {
          item.returnRequest.status = "rejected";
          item.returnRequest.processedAt = new Date();
          item.status = "Return_Rejected";
        }
      });
    } else {
      order.items.forEach((item) => {
        if (item.returnRequest?.status === "pending") {
          item.returnRequest.status = "rejected";
          item.returnRequest.processedAt = new Date();
        }
      });
    }

    await order.save();
    res.json({ message: "Return request rejected successfully" });
  } catch (error) {
    res.status(500).json({ message: "Error rejecting return request" });
  }
};

const logout = async (req, res) => {
  try {
    req.session.destroy((err) => {
      if (err) {
        res.status(400).send("something went wrong");
      }
    });
    res.redirect("/admin/login");
  } catch (err) {
    res.status(400).send("something went wrong");
  }
};

module.exports = {
  loadLogin,
  login,
  loadDashboard,
  users,
  usersBlock,
  usersUnblock,
  categories,
  categoriesAdd,
  categoriesEdit,
  listUnlist,
  products,
  productsAdd,
  productsUpdate,
  productListUnlist,
  loadOrders,
  filterOrders,
  orderDetails,
  orderStatus,
  productCancel,
  productStatus,
  returnDetails,
  returnApprove,
  returnReject,
  logout,
};
