const mongoose = require("mongoose");
const ElementSchema = new mongoose.Schema({}, { strict: false, _id: false });
const templateSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    image: { type: String },
    elements: { type: [ElementSchema], default: [] },
    createdAt: { type: Date, default: Date.now },
  },
  { strict: false }
);

module.exports = mongoose.model("Template", templateSchema);
