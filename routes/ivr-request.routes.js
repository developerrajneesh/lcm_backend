const express = require("express");
const router = express.Router();
const {
  createIvrRequest,
  getAllIvrRequests,
  getUserIvrRequests,
  getIvrRequestById,
  updateIvrRequestStatus,
} = require("../controllers/ivr-request.controller");

// POST /api/v1/ivr-requests - Create new IVR request
router.post("/", createIvrRequest);

// GET /api/v1/ivr-requests - Get all IVR requests (Admin only)
router.get("/", getAllIvrRequests);

// GET /api/v1/ivr-requests/my-requests - Get user's IVR requests
router.get("/my-requests", getUserIvrRequests);

// GET /api/v1/ivr-requests/:id - Get single IVR request
router.get("/:id", getIvrRequestById);

// PUT /api/v1/ivr-requests/:id/status - Update IVR request status (Admin only)
router.put("/:id/status", updateIvrRequestStatus);

module.exports = router;

