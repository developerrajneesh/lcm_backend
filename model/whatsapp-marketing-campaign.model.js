const mongoose = require("mongoose");

/**
 * Per-user WhatsApp marketing campaigns (saved from dashboard).
 */
const whatsappMarketingCampaignSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    publicId: { type: String, required: true },
    name: { type: String, default: "Untitled Campaign" },
    status: { type: String, default: "Active" },
    recipients: { type: Number, default: 0 },
    sent: { type: Number, default: 0 },
    opened: { type: Number, default: 0 },
    template: { type: String, default: null },
    contactList: { type: String, default: "all" },
    description: { type: String, default: "" },
    scheduleDate: { type: String, default: null },
    scheduleTime: { type: String, default: null },
    failed: { type: Number, default: 0 },
    errors: { type: mongoose.Schema.Types.Mixed, default: [] },
  },
  { timestamps: true }
);

whatsappMarketingCampaignSchema.index({ userId: 1, publicId: 1 }, { unique: true });

module.exports = mongoose.model("WhatsappMarketingCampaign", whatsappMarketingCampaignSchema);
