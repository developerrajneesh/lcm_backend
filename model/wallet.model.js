const mongoose = require("mongoose");

const transactionSchema = new mongoose.Schema({
  type: {
    type: String,
    enum: ["credit", "debit"],
    required: true,
  },
  amount: {
    type: Number,
    required: true,
    min: 0,
  },
  description: {
    type: String,
    required: true,
  },
  status: {
    type: String,
    enum: ["pending", "completed", "failed", "cancelled"],
    default: "pending",
  },
  paymentMethod: {
    type: String,
    enum: ["credit_card", "debit_card", "upi", "bank_transfer", "wallet", "other"],
    default: "other",
  },
  paymentId: {
    type: String,
    default: "",
  },
  referenceId: {
    type: String,
    default: "",
  },
  metadata: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },
}, {
  timestamps: true,
});

const walletSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
    unique: true,
  },
  balance: {
    type: Number,
    default: 0,
    min: 0,
  },
  currency: {
    type: String,
    default: "INR",
  },
  transactions: [transactionSchema],
  isActive: {
    type: Boolean,
    default: true,
  },
  lastTransactionAt: {
    type: Date,
    default: null,
  },
}, {
  timestamps: true,
});

// Index for faster queries
walletSchema.index({ userId: 1 });
walletSchema.index({ "transactions.createdAt": -1 });

const Wallet = mongoose.model("Wallet", walletSchema);

module.exports = Wallet;

