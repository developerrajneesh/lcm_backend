const mongoose = require("mongoose");

const billingPricesSchema = new mongoose.Schema(
  {
    monthly: { type: Number, default: null },
    quarterly: { type: Number, default: null },
    halfYearly: { type: Number, default: null },
    yearly: { type: Number, default: null },
  },
  { _id: false }
);

const subscriptionPlanSchema = new mongoose.Schema(
  {
    planId: {
      type: Number,
      required: true,
      unique: true,
      index: true,
    },
    name: { type: String, required: true, trim: true },
    regularPrice: { type: Number, default: 0, min: 0 },
    earlyBirdPrice: { type: Number, default: 0, min: 0 },
    discount: { type: Number, default: 0, min: 0 },
    period: { type: String, default: "month" },
    billingPrices: { type: billingPricesSchema, default: {} },
    /** Feature slugs copied to user subscription for access checks */
    features: [{ type: String, trim: true }],
    /** Marketing bullet lines on pricing UI */
    bullets: [{ type: String, trim: true }],
    popular: { type: Boolean, default: false },
    isPaid: { type: Boolean, default: true },
    isFree: { type: Boolean, default: false },
    displayOrder: { type: Number, default: 0 },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

subscriptionPlanSchema.index({ active: 1, displayOrder: 1 });

module.exports = mongoose.model("SubscriptionPlan", subscriptionPlanSchema);
