const mongoose = require("mongoose");

const ugcRequestSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
  },
  fullName: {
    type: String,
    required: true,
  },
  phoneNumber: {
    type: String,
    required: true,
  },
  whatsappNumber: {
    type: String,
    required: true,
  },
  email: {
    type: String,
    required: true,
  },
  numberOfVideos: {
    type: Number,
    required: true,
  },
  languagePreference: {
    type: String,
    enum: ["English", "Hindi"],
    required: true,
  },
  companyBrandName: {
    type: String,
    default: "",
  },
  additionalRequirements: {
    type: String,
    default: "",
  },
  status: {
    type: String,
    enum: ["pending", "in_progress", "completed", "cancelled"],
    default: "pending",
  },
  adminNotes: {
    type: String,
    default: "",
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
  updatedAt: {
    type: Date,
    default: Date.now,
  },
});

// Update the updatedAt field before saving
ugcRequestSchema.pre("save", function (next) {
  this.updatedAt = Date.now();
  next();
});

module.exports = mongoose.model("UgcRequest", ugcRequestSchema);

