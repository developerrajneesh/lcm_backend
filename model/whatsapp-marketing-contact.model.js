const mongoose = require("mongoose");

/**
 * Per-user WhatsApp marketing contacts (dashboard / bulk send).
 */
const whatsappMarketingContactSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    /** WhatsApp Business Account id — scopes contacts per WABA (user may switch / use several over time). */
    businessAccountId: { type: String, default: null },
    /** Stable id returned to clients (UUID) */
    publicId: { type: String, required: true },
    name: { type: String, required: true },
    phone: { type: String, required: true },
    email: { type: String, default: "" },
    status: { type: String, default: "Active" },
    lastContact: { type: Date, default: Date.now },
    company: { type: String, default: "" },
    tags: [{ type: String }],
    notes: { type: String, default: "" },
  },
  { timestamps: true }
);

whatsappMarketingContactSchema.index({ userId: 1, publicId: 1 }, { unique: true });
whatsappMarketingContactSchema.index(
  { userId: 1, businessAccountId: 1, phone: 1 },
  { unique: true }
);

module.exports = mongoose.model("WhatsappMarketingContact", whatsappMarketingContactSchema);
