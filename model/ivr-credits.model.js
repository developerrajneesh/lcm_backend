const mongoose = require("mongoose");

const ivrCreditsSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    ivrRequestId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "IvrRequest",
      required: true,
    },
    ivrType: {
      type: String,
      required: true,
      enum: ["15s", "30s"],
    },
    credits: {
      type: Number,
      required: true,
      min: 5000,
    },
    pricePerCredit: {
      type: Number,
      required: true,
    },
    totalAmount: {
      type: Number,
      required: true,
    },
    razorpayOrderId: {
      type: String,
      default: "",
    },
    razorpayPaymentId: {
      type: String,
      default: "",
    },
    paymentStatus: {
      type: String,
      enum: ["pending", "completed", "failed"],
      default: "pending",
    },
    paymentDate: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Indexes
ivrCreditsSchema.index({ userId: 1, createdAt: -1 });
ivrCreditsSchema.index({ paymentStatus: 1 });
ivrCreditsSchema.index({ razorpayOrderId: 1 });

module.exports = mongoose.model("IvrCredits", ivrCreditsSchema);

