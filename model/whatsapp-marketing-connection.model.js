const mongoose = require("mongoose");

/**
 * Per-user WhatsApp Cloud API credentials (manual connect or Embedded Signup).
 */
const whatsappMarketingConnectionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
      index: true,
    },
    phoneNumberId: { type: String, required: true },
    accessToken: { type: String, required: true },
    /** WABA id */
    businessAccountId: { type: String, default: null },
    /** Meta business id from embedded signup (optional) */
    metaBusinessId: { type: String, default: null },
    webhookVerifyToken: { type: String, default: null },
    phoneNumber: { type: String, default: null },
    verifiedName: { type: String, default: null },
    connected: { type: Boolean, default: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model(
  "WhatsappMarketingConnection",
  whatsappMarketingConnectionSchema
);
