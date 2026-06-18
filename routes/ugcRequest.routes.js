const express = require("express");
const router = express.Router();
const {
  createUgcRequest,
  getUserUgcRequests,
  getAllUgcRequests,
  getUgcRequestById,
  updateUgcRequestStatus,
} = require("../controllers/ugcRequest.controller");

// User routes
router.post("/", createUgcRequest);
router.get("/user/:userId", getUserUgcRequests);
router.get("/user", getUserUgcRequests); // Get current user's requests

// Admin routes
router.get("/all", getAllUgcRequests);
router.get("/:id", getUgcRequestById);
router.put("/:id/status", updateUgcRequestStatus);

module.exports = router;

