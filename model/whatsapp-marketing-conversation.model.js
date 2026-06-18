const mongoose = require("mongoose");

const whatsappMarketingMessageSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    from: { type: String, default: "" },
    text: { type: String, default: "" },
    timestamp: { type: String, default: "" },
    type: { type: String, enum: ["received", "sent"], required: true },
    /** Meta message.type: text, image, video, document, audio, sticker, … */
    contentKind: { type: String, default: "text" },
    /** Graph media id — fetch binary via WhatsApp Marketing media endpoint */
    mediaId: { type: String, default: null },
    mimeType: { type: String, default: "" },
    fileName: { type: String, default: "" },
  },
  { _id: false }
);

/**
 * Inbound/outbound WhatsApp threads per dashboard user (webhook + replies).
 */
const whatsappMarketingConversationSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    /** Client-facing conversation id (UUID) */
    publicId: { type: String, required: true },
    /** Customer WhatsApp id (digits, as Meta sends) */
    phone: { type: String, required: true },
    phoneNormalized: { type: String, required: true },
    /** Graph API phone_number_id for outbound sends */
    phoneNumberId: { type: String, default: null },
    /** WABA id from webhook entry.id (authoritative for this thread vs stale connection doc) */
    businessAccountId: { type: String, default: null },
    name: { type: String, default: "" },
    lastMessage: { type: String, default: "" },
    lastMessageAt: { type: Date, default: Date.now },
    unread: { type: Boolean, default: false },
    /** Inbound messages not yet “seen” in inbox (cleared when thread is opened). */
    unreadCount: { type: Number, default: 0 },
    lastSentBy: { type: String, default: null },
    messages: { type: [whatsappMarketingMessageSchema], default: [] },
  },
  { timestamps: true }
);

whatsappMarketingConversationSchema.index({ userId: 1, publicId: 1 }, { unique: true });
/** One thread per user + WABA + customer phone (user may connect multiple WABAs over time). */
whatsappMarketingConversationSchema.index(
  { userId: 1, businessAccountId: 1, phoneNormalized: 1 },
  { unique: true }
);

module.exports = mongoose.model(
  "WhatsappMarketingConversation",
  whatsappMarketingConversationSchema
);
