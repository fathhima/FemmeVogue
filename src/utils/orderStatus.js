const canFulfill = order => order.paymentMethod === 'cod'
  ? ['pending', 'not-paid', 'paid', 'completed'].includes(order.paymentStatus)
  : ['paid', 'completed'].includes(order.paymentStatus);

function allowedOrderStatuses(order) {
  if (!canFulfill(order)) return [];
  const next = { pending: 'processing', processing: 'shipped', shipped: 'delivered' };
  const allowed = next[order.orderStatus] ? [next[order.orderStatus]] : [];
  const itemsCanBeCancelled = (order.items || []).every(item =>
    item.cancelled || item.status === 'cancelled' || ['pending', 'processing'].includes(item.status)
  );
  if (order.paymentMethod === 'cod' && ['pending', 'processing'].includes(order.orderStatus) && itemsCanBeCancelled) allowed.push('cancelled');
  return allowed;
}

function allowedItemStatuses(order, item) {
  if (!canFulfill(order) || !['processing', 'shipped'].includes(order.orderStatus) || item.cancelled || item.status === 'cancelled') return [];
  const next = { pending: 'processing', processing: 'shipped', shipped: 'delivered' };
  return next[item.status] ? [next[item.status]] : [];
}

module.exports = { allowedOrderStatuses, allowedItemStatuses };
