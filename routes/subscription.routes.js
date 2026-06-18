const express = require("express");
const router = express.Router();
const { requireAdmin } = require("../middlewares/authUser.middleware");
const subscriptionPlanController = require("../controllers/subscription-plan.controller");
const {
  createOrder,
  verifyPayment,
  getPaymentStatus,
  handleWebhook,
  getPaymentHistory,
  getActiveSubscription,
  assignSubscription,
  getUserSubscription,
} = require("../controllers/subscription.controller");

// Middleware to check authentication (you can add your auth middleware here)
// const { authenticateUser } = require("../middleware/auth");

// Razorpay Webhook
// Note: Raw body middleware is applied globally in index.js before body parsers
router.post("/webhook", handleWebhook);

router.get("/plans", subscriptionPlanController.listPublicPlans);
router.get("/admin/plans", requireAdmin, subscriptionPlanController.listAdminPlans);
router.post("/admin/plans", requireAdmin, subscriptionPlanController.createPlan);
router.put("/admin/plans/:planId", requireAdmin, subscriptionPlanController.updatePlan);
router.delete("/admin/plans/:planId", requireAdmin, subscriptionPlanController.deletePlan);

// Create Razorpay order
router.post("/create-order", createOrder);

// Verify payment
router.post("/verify-payment", verifyPayment);

// Get payment status
router.get("/payment-status/:paymentId", getPaymentStatus);

// Get active subscription
router.get("/active-subscription", getActiveSubscription);

// Get payment history
router.get("/payment-history", getPaymentHistory);

// Admin: Assign subscription to user
router.post("/assign", assignSubscription);

// Get subscription for a specific user (for admin)
router.get("/user/:userId", getUserSubscription);

module.exports = router;

