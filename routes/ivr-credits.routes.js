const express = require("express");
const router = express.Router();
const {
  createOrder,
  verifyPayment,
  getAllCreditsPurchases,
  getUserCreditsPurchases,
} = require("../controllers/ivr-credits.controller");

// Create Razorpay order
router.post("/create-order", createOrder);

// Verify payment
router.post("/verify-payment", verifyPayment);

// Get all credits purchases (Admin only)
router.get("/", getAllCreditsPurchases);

// Get user's credits purchases
router.get("/my-purchases", getUserCreditsPurchases);

module.exports = router;

