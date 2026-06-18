const express = require("express");
const router = express.Router();
const {
  saveImageTexts,
  getImageTextsById,
  getAllImageTexts,
  deleteImageTexts,
  updateImageTexts,
} = require("../controllers/image-text.controller");

// Save image-text data
router.post("/", saveImageTexts);

// Get all image-texts (for gallery)
router.get("/", getAllImageTexts);

// Get image-text by ID
router.get("/:id", getImageTextsById);

// Update image-text by ID
router.put("/:id", updateImageTexts);

// Delete image-text by ID
router.delete("/:id", deleteImageTexts);

module.exports = router;

