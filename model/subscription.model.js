const mongoose = require("mongoose");

const subscriptionSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
  },
  planId: {
    type: Number,
    required: true,
  },
  planName: {
    type: String,
    required: true,
  },
  // Razorpay payment details
  razorpayOrderId: {
    type: String,
    required: true,
    index: true,
  },
  razorpayPaymentId: {
    type: String,
    required: true,
    unique: true,
    index: true,
  },
  razorpaySignature: {
    type: String,
    required: true,
  },
  // Payment details
  amount: {
    type: Number,
    required: true,
    min: 0,
  },
  currency: {
    type: String,
    default: "INR",
  },
  paymentStatus: {
    type: String,
    enum: ["pending", "authorized", "captured", "failed", "refunded", "partially_refunded"],
    default: "pending",
  },
  paymentMethod: {
    type: String,
    default: null,
  },
  // Subscription details
  subscriptionStatus: {
    type: String,
    enum: ["active", "expired", "cancelled", "pending"],
    default: "pending",
  },
  startDate: {
    type: Date,
    default: Date.now,
  },
  endDate: {
    type: Date,
    default: null,
  },
  // Webhook data
  webhookData: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },
  // Additional metadata
  metadata: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },
  billingCycle: {
    type: String,
    default: "monthly",
  },
  billingLabel: {
    type: String,
    default: null,
  },
  featureKeys: {
    type: [String],
    default: [],
  },
}, {
  timestamps: true,
});

// Indexes for faster queries
subscriptionSchema.index({ userId: 1, subscriptionStatus: 1 });
subscriptionSchema.index({ razorpayOrderId: 1 });
subscriptionSchema.index({ razorpayPaymentId: 1 });
subscriptionSchema.index({ createdAt: -1 });

// Method to check if subscription is active
subscriptionSchema.methods.isActive = function() {
  if (this.subscriptionStatus !== "active") return false;
  if (this.endDate && new Date() > this.endDate) return false;
  return true;
};

// Method to calculate end date based on plan
subscriptionSchema.methods.calculateEndDate = function() {
  const startDate = this.startDate || new Date();
  // Assuming monthly subscription (30 days)
  const endDate = new Date(startDate);
  endDate.setMonth(endDate.getMonth() + 1);
  return endDate;
};

const Subscription = mongoose.model("Subscription", subscriptionSchema);

module.exports = Subscription;

