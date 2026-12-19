const Offer = require('../models/offer')

const calculateDiscount = (price, offer) => {
    if (!offer || !price || price < offer.minPurchaseAmount) {
        return 0;
    }

    let discountAmount = 0;
    
    if (offer.discountType === 'percentage') {
        discountAmount = (price * offer.discountValue) / 100;
        if (offer.maxDiscountAmount) {
            discountAmount = Math.min(discountAmount, offer.maxDiscountAmount);
        }
    } else {
        discountAmount = offer.discountValue;
    }
    return Math.min(discountAmount, price);
};

const getApplicableOffers = async (product, category) => {
    try {
        const currentDate = new Date();
        return await Offer.find({
            isActive: true,
            startDate: { $lte: currentDate },
            endDate: { $gte: currentDate },
            $or: [
                { type: 'product', applicableFor: product._id },
                { type: 'category', applicableFor: category._id }
            ]
        }).sort({ discountValue: -1 });
    } catch (error) {
        console.error('Error getting applicable offers:', error);
        return [];
    }
};

const priceWithOffers = (variant, offers) => {
    const price = typeof variant === 'number' ? variant : variant?.price;
    const discountAmount = offers.reduce((best, offer) => Math.max(best, calculateDiscount(price, offer)), 0);
    return { originalPrice: price, finalPrice: price - discountAmount, discountAmount, hasOffer: discountAmount > 0 };
};

const calculateFinalPrice = async (product, variant) => {
    const price = typeof variant === 'number' ? variant : variant?.price;
    try {
        const offers = await getApplicableOffers(product, product.category);
        return priceWithOffers(variant, offers);
    } catch (error) {
        console.error('Error calculating final price:', error);
        return {
            originalPrice: price,
            finalPrice: price,
            discountAmount: 0,
            hasOffer: false
        };
    }
};

module.exports = {
    calculateDiscount,
    getApplicableOffers,
    calculateFinalPrice,
    priceWithOffers
}
