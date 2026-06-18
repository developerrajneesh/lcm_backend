const mongoose = require("mongoose");

const appSettingsSchema = new mongoose.Schema(
  {
    /** When true, iOS app shows web-only payment flow (no in-app Razorpay). */
    iosWebPaymentOnly: { type: Boolean, default: false },
  },
  { timestamps: true },
);

module.exports = mongoose.model("AppSettings", appSettingsSchema);
