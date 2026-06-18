const mongoose = require("mongoose");

const notificationSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
    index: true,
  },
  type: {
    type: String,
    enum: [
      "ugc_request_created",
      "ugc_request_status_updated",
      "payment_success",
      "payment_failed",
      "subscription_activated",
      "subscription_expired",
      "referral_reward",
      "general",
    ],
    required: true,
  },
  title: {
    type: String,
    required: true,
  },
  message: {
    type: String,
    required: true,
  },
  isRead: {
    type: Boolean,
    default: false,
    index: true,
  },
  link: {
    type: String,
    default: null, // Optional link to navigate to (e.g., "/admin/ugc-requests", "/user/ugc-pro-video")
  },
  metadata: {
    type: mongoose.Schema.Types.Mixed,
    default: {}, // Store additional data like requestId, paymentId, etc.
  },
  createdAt: {
    type: Date,
    default: Date.now,
    index: true,
  },
});

// Index for efficient queries
notificationSchema.index({ userId: 1, isRead: 1, createdAt: -1 });

module.exports = mongoose.model("Notification", notificationSchema);

