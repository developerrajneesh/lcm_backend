const express = require("express");
const router = express.Router();
const {
  registerUser,
  loginUser,
  getUserById,
  getAllUsers,
  updateUserProfile,
  changePassword,
  deleteUser,
  toggleUserSuspension,
  verifyOTP,
  resendOTP,
  requestPasswordReset,
  verifyPasswordResetOTP,
  resetPassword,
  resendPasswordResetOTP,
  getUserReferrals,
  checkAndAssignReferralCode,
} = require("../controllers/user.auth.controller");

// Authentication routes (must come before dynamic routes)
router.post("/register", registerUser);
router.post("/login", loginUser);
router.get("/all", getAllUsers); // Get all users (admin)
router.post("/resend-otp", resendOTP);
router.post("/verify-otp", verifyOTP);
router.post("/forgot-password", requestPasswordReset);
router.post("/verify-reset-otp", verifyPasswordResetOTP);
router.post("/reset-password", resetPassword);
router.post("/resend-reset-otp", resendPasswordResetOTP);

// Referral routes (must come before dynamic routes)
router.get("/referrals/:userId", getUserReferrals);
router.post("/assign-referral-code/:id", checkAndAssignReferralCode);

// User profile routes (must come after static routes)
router.get("/:id", getUserById);
router.put("/:id/profile", updateUserProfile);
router.put("/:id/password", changePassword);
router.delete("/:id", deleteUser);
router.put("/:id/suspend", toggleUserSuspension);

module.exports = router;
