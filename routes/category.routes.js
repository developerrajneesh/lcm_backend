const express = require("express");
const router = express.Router();
const {
  getAllCategories,
  getActiveCategories,
  getCategoryById,
  createCategory,
  updateCategory,
  deleteCategory,
} = require("../controllers/category.controller");

// GET /api/v1/categories - Get all categories
router.get("/", getAllCategories);

// GET /api/v1/categories/active - Get active categories only (must be before /:id)
router.get("/active", getActiveCategories);

// GET /api/v1/categories/:id - Get single category
router.get("/:id", getCategoryById);

// POST /api/v1/categories - Create new category
router.post("/", createCategory);

// PUT /api/v1/categories/:id - Update category
router.put("/:id", updateCategory);

// DELETE /api/v1/categories/:id - Delete category
router.delete("/:id", deleteCategory);

module.exports = router;

