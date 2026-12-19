const Order = require('../../models/order');
const moment = require('moment');

// Reports use Indian calendar dates. COD revenue is included after delivery;
// online and wallet orders are included once payment is confirmed.
function reportQuery(startDate, endDate) {
  const start = moment.parseZone(startDate + 'T00:00:00+05:30', 'YYYY-MM-DDTHH:mm:ssZ', true);
  const end = moment.parseZone(endDate + 'T23:59:59.999+05:30', 'YYYY-MM-DDTHH:mm:ss.SSSZ', true);
  if (!start.isValid() || !end.isValid() || start.isAfter(end)) throw new Error('Enter a valid date range.');
  return {
    orderedAt: { $gte: start.toDate(), $lte: end.toDate() },
    orderStatus: { $in: ['processing', 'shipped', 'delivered'] },
    $or: [
      { paymentMethod: 'cod', orderStatus: 'delivered', paymentStatus: { $in: ['paid', 'completed'] } },
      { paymentMethod: { $in: ['razorpay', 'wallet'] }, paymentStatus: { $in: ['paid', 'completed'] } }
    ]
  };
}

function activeItems(order) {
  return (order.items || []).filter(item => !item.cancelled && item.status !== 'cancelled' &&
    !['approved', 'completed'].includes(item.returnRequest?.status));
}

function orderAmounts(order) {
  const itemDiscount = activeItems(order).reduce((sum, item) => {
    const original = Number(item.originalPrice);
    const actual = Number(item.price);
    return sum + (item.originalPrice != null && Number.isFinite(original) && Number.isFinite(actual)
      ? Math.max(0, original - actual) * (Number(item.quantity) || 0) : 0);
  }, 0);
  return {
    grossSales: (Number(order.subtotal) || 0) + itemDiscount,
    discounts: itemDiscount,
    couponDeductions: Number(order.couponDiscount) || 0,
    shipping: Number(order.shippingCharge) || 0,
    netSales: Number(order.finalTotal) || 0
  };
}

function dateKey(date, reportType) {
  const day = moment(date).utcOffset(330);
  if (reportType === 'weekly') return day.isoWeekYear() + '-W' + String(day.isoWeek()).padStart(2, '0');
  if (reportType === 'monthly') return day.format('YYYY-MM');
  if (reportType === 'yearly') return day.format('YYYY');
  return day.format('YYYY-MM-DD');
}

function summarizeOrders(orders, reportType) {
  const summary = { totalSales: 0, totalOrders: 0, totalDiscount: 0, netRevenue: 0 };
  const groups = new Map();
  for (const order of orders) {
    const amounts = orderAmounts(order);
    summary.totalSales += amounts.grossSales;
    summary.totalOrders++;
    summary.totalDiscount += amounts.discounts + amounts.couponDeductions;
    summary.netRevenue += amounts.netSales;
    const date = dateKey(order.orderedAt, reportType);
    if (!groups.has(date)) groups.set(date, { date, orders: 0, grossSales: 0, discounts: 0, couponDeductions: 0, shipping: 0, netSales: 0 });
    const group = groups.get(date);
    group.orders++;
    for (const field of ['grossSales', 'discounts', 'couponDeductions', 'shipping', 'netSales']) group[field] += amounts[field];
  }
  return { summary, details: [...groups.values()] };
}

function buildTopPerformers(orders) {
  const products = new Map(), categories = new Map(), brands = new Map();
  const add = (map, key, name, quantity, amount) => {
    if (!map.has(key)) map.set(key, { name, totalSales: 0, totalQuantity: 0 });
    const entry = map.get(key);
    entry.totalSales += amount;
    entry.totalQuantity += quantity;
  };
  for (const order of orders) for (const item of activeItems(order)) {
    const quantity = Number(item.quantity) || 0;
    const amount = (Number(item.price) || 0) * quantity;
    const product = item.productId;
    add(products, product ? String(product._id) : 'unavailable', product?.brandName || 'Unavailable product', quantity, amount);
    add(categories, product?.category ? String(product.category._id) : 'unavailable', product?.category?.name || 'Unavailable category', quantity, amount);
    add(brands, product?.brandName || 'unavailable', product?.brandName || 'Unavailable brand', quantity, amount);
  }
  const top = map => [...map.values()].sort((a, b) => b.totalSales - a.totalSales).slice(0, 10);
  return { topProducts: top(products), topCategories: top(categories), topBrands: top(brands) };
}

const generateReport = async (req, res) => {
  try {
    const { reportType, startDate, endDate } = req.body;
    if (!['daily', 'weekly', 'monthly', 'yearly', 'custom'].includes(reportType) || typeof startDate !== 'string' || typeof endDate !== 'string') {
      return res.status(400).json({ success: false, message: 'Choose a report type and valid date range.' });
    }
    const query = reportQuery(startDate, endDate);
    const orders = await Order.find(query).sort({ orderedAt: 1 }).populate({
      path: 'items.productId', select: 'brandName category', populate: { path: 'category', select: 'name' }
    }).lean();
    return res.json({ success: true, ...summarizeOrders(orders, reportType), ...buildTopPerformers(orders) });
  } catch (error) {
    if (error.message === 'Enter a valid date range.') return res.status(400).json({ success: false, message: error.message });
    console.error('Error generating report:', error);
    return res.status(500).json({ success: false, message: 'Error generating report' });
  }
};

const topPerformers = async (req, res) => {
  try {
    const { startDate, endDate } = req.body;
    if (typeof startDate !== 'string' || typeof endDate !== 'string') return res.status(400).json({ success: false, message: 'Choose a valid date range.' });
    const orders = await Order.find(reportQuery(startDate, endDate)).populate({
      path: 'items.productId', select: 'brandName category', populate: { path: 'category', select: 'name' }
    }).lean();
    return res.json({ success: true, ...buildTopPerformers(orders) });
  } catch (error) {
    if (error.message === 'Enter a valid date range.') return res.status(400).json({ success: false, message: error.message });
    console.error('Error fetching top performers:', error);
    return res.status(500).json({ success: false, message: 'Error fetching top performers' });
  }
};

module.exports = { generateReport, topPerformers, reportQuery, summarizeOrders };
