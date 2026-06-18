const mongoose = require("mongoose");

const fcmTokenSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: false, // User ID is optional - can be null initially
    default: null,
    index: true,
  },
  deviceToken: {
    type: String,
    required: true,
    unique: true, // Prevent duplicate tokens
    index: true,
  },
  platform: {
    type: String,
    enum: ["android", "ios", "web"],
    required: true,
    default: "android",
  },
  createdAt: {
    type: Date,
    default: Date.now,
    index: true,
  },
  updatedAt: {
    type: Date,
    default: Date.now,
  },
});

// Index for efficient queries
fcmTokenSchema.index({ userId: 1, platform: 1 });
fcmTokenSchema.index({ deviceToken: 1 }); // For quick token lookup
fcmTokenSchema.index({ createdAt: -1 });

// Update updatedAt before saving
fcmTokenSchema.pre("save", function (next) {
  this.updatedAt = Date.now();
  next();
});

module.exports = mongoose.model("FCMToken", fcmTokenSchema);

