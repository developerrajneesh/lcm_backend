const mongoose = require("mongoose");

const ivrRequestSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    // User Details
    fullName: {
      type: String,
      required: true,
      trim: true,
    },
    mobileNumber: {
      type: String,
      required: true,
      trim: true,
    },
    emailId: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    // Account Details
    accountUserId: {
      type: String,
      required: true,
      trim: true,
    },
    accountPassword: {
      type: String,
      required: true,
    },
    // Business Details
    companyName: {
      type: String,
      required: true,
      trim: true,
    },
    businessType: {
      type: String,
      required: true,
      enum: ["Individual", "Proprietorship", "Partnership", "Pvt Ltd", "Other"],
    },
    state: {
      type: String,
      required: true,
      trim: true,
    },
    // IVR Type
    ivrType: {
      type: String,
      required: true,
      enum: ["15s", "30s"],
      default: "15s",
    },
    // GST Details (optional)
    gstCertificate: {
      type: String,
      default: "",
    },
    // Status
    status: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
    },
    // Admin Notes (for rejection)
    adminNotes: {
      type: String,
      default: "",
    },
    // Approval/Rejection details
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Index for faster queries (non-unique to allow multiple requests per user)
// IMPORTANT: All indexes must be non-unique to allow users to re-apply after rejection
ivrRequestSchema.index({ userId: 1, createdAt: -1 }, { unique: false, background: true });
ivrRequestSchema.index({ status: 1 }, { background: true });
// Compound index to prevent duplicate pending/approved requests (enforced in application logic)
ivrRequestSchema.index({ userId: 1, status: 1 }, { unique: false, background: true });

// Explicitly prevent any unique index on userId alone
// This ensures users can have multiple requests (e.g., one rejected, one new)
ivrRequestSchema.index({ userId: 1 }, { unique: false, background: true, sparse: false });

module.exports = mongoose.model("IvrRequest", ivrRequestSchema);

