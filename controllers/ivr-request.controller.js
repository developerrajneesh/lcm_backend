const IvrRequest = require("../model/ivr-request.model");
const User = require("../model/user.model");
const uploadToS3 = require("../services/s3.service");

// Create IVR request
exports.createIvrRequest = async (req, res) => {
  try {
    const userId = req.headers["user-id"];

    if (!userId) {
      return res.status(401).json({
        success: false,
        error: "User ID is required",
      });
    }

    // Check if user already has a pending or approved request (only allow re-apply if rejected)
    const existingRequest = await IvrRequest.findOne({
      userId,
      status: { $in: ["pending", "approved"] },
    });

    if (existingRequest) {
      const statusMessage = existingRequest.status === "pending" 
        ? "You already have a pending IVR request. Please wait for admin approval."
        : "You already have an approved IVR account. Please use your existing credentials.";
      return res.status(400).json({
        success: false,
        error: statusMessage,
      });
    }

    const {
      fullName,
      mobileNumber,
      emailId,
      userId: accountUserId, // Frontend sends "userId" for account user ID
      password: accountPassword, // Frontend sends "password" for account password
      companyName,
      businessType,
      state,
      ivrType,
    } = req.body;

    // Validation - check both renamed and original field names
    const accountUserIdValue = accountUserId || req.body.userId;
    const accountPasswordValue = accountPassword || req.body.password;

    if (
      !fullName ||
      !mobileNumber ||
      !emailId ||
      !accountUserIdValue ||
      !accountPasswordValue ||
      !companyName ||
      !businessType ||
      !state
    ) {
      return res.status(400).json({
        success: false,
        error: "All required fields must be filled",
      });
    }

    // Validate IVR Type (use default "15s" if not provided)
    const validIvrTypes = ["15s", "30s"];
    const trimmedIvrType = ivrType ? ivrType.trim() : "15s";
    if (!validIvrTypes.includes(trimmedIvrType)) {
      return res.status(400).json({
        success: false,
        error: `Invalid IVR Type. Must be one of: ${validIvrTypes.join(", ")}`,
      });
    }

    // Create IVR request
    const ivrRequest = new IvrRequest({
      userId,
      fullName: fullName.trim(),
      mobileNumber: mobileNumber.trim(),
      emailId: emailId.trim().toLowerCase(),
      accountUserId: accountUserIdValue.trim(),
      accountPassword: accountPasswordValue, // Store password (encrypted in production)
      companyName: companyName.trim(),
      businessType,
      state: state.trim(),
      ivrType: trimmedIvrType,
      gstCertificate: "", // GST certificate is optional, set to empty string
      status: "pending",
    });

    console.log("Creating IVR request with ivrType:", trimmedIvrType);
    await ivrRequest.save();
    console.log("IVR request saved successfully. ivrType:", ivrRequest.ivrType);

    res.status(201).json({
      success: true,
      data: ivrRequest,
      message: "IVR request submitted successfully",
    });
  } catch (error) {
    console.error("Error creating IVR request:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to create IVR request",
    });
  }
};

// Get all IVR requests (Admin only)
exports.getAllIvrRequests = async (req, res) => {
  try {
    const adminId = req.headers["user-id"];
    const { status } = req.query;

    if (!adminId) {
      return res.status(401).json({
        success: false,
        error: "User ID is required",
      });
    }

    // Verify user is admin
    const admin = await User.findById(adminId);
    if (!admin || admin.role !== "admin") {
      return res.status(403).json({
        success: false,
        error: "Admin access required",
      });
    }

    // Build query
    const query = {};
    if (status && status !== "all") {
      query.status = status;
    }

    const requests = await IvrRequest.find(query)
      .populate("userId", "name email profileImage")
      .populate("reviewedBy", "name email")
      .sort({ createdAt: -1 });

    res.json({
      success: true,
      data: requests,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch IVR requests",
    });
  }
};

// Get user's IVR requests
exports.getUserIvrRequests = async (req, res) => {
  try {
    const userId = req.headers["user-id"];

    if (!userId) {
      return res.status(401).json({
        success: false,
        error: "User ID is required",
      });
    }

    // Convert userId to ObjectId if it's a valid MongoDB ObjectId
    const mongoose = require("mongoose");
    let queryUserId = userId;
    if (mongoose.Types.ObjectId.isValid(userId)) {
      queryUserId = new mongoose.Types.ObjectId(userId);
    }

    const requests = await IvrRequest.find({ userId: queryUserId })
      .populate("reviewedBy", "name email")
      .sort({ createdAt: -1 });

    console.log(`Found ${requests.length} IVR requests for user ${userId}`);

    res.json({
      success: true,
      data: requests,
    });
  } catch (error) {
    console.error("Error fetching user IVR requests:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch IVR requests",
    });
  }
};

// Get single IVR request
exports.getIvrRequestById = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.headers["user-id"];

    if (!userId) {
      return res.status(401).json({
        success: false,
        error: "User ID is required",
      });
    }

    const request = await IvrRequest.findById(id)
      .populate("userId", "name email profileImage")
      .populate("reviewedBy", "name email");

    if (!request) {
      return res.status(404).json({
        success: false,
        error: "IVR request not found",
      });
    }

    // Verify user has access (either owner or admin)
    const user = await User.findById(userId);
    if (String(request.userId) !== userId && (!user || user.role !== "admin")) {
      return res.status(403).json({
        success: false,
        error: "Unauthorized access",
      });
    }

    res.json({
      success: true,
      data: request,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch IVR request",
    });
  }
};

// Update IVR request status (Admin only)
exports.updateIvrRequestStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, adminNotes } = req.body;
    const adminId = req.headers["user-id"];

    if (!adminId) {
      return res.status(401).json({
        success: false,
        error: "User ID is required",
      });
    }

    // Verify user is admin
    const admin = await User.findById(adminId);
    if (!admin || admin.role !== "admin") {
      return res.status(403).json({
        success: false,
        error: "Admin access required",
      });
    }

    if (!status || !["pending", "approved", "rejected"].includes(status)) {
      return res.status(400).json({
        success: false,
        error: "Valid status is required (pending, approved, or rejected)",
      });
    }

    const updateData = {
      status,
      reviewedBy: adminId,
      reviewedAt: new Date(),
    };

    if (status === "rejected" && adminNotes) {
      updateData.adminNotes = adminNotes.trim();
    } else if (status === "approved") {
      updateData.adminNotes = ""; // Clear notes on approval
    }

    const request = await IvrRequest.findByIdAndUpdate(id, updateData, {
      new: true,
      runValidators: true,
    })
      .populate("userId", "name email profileImage")
      .populate("reviewedBy", "name email");

    if (!request) {
      return res.status(404).json({
        success: false,
        error: "IVR request not found",
      });
    }

    res.json({
      success: true,
      data: request,
      message: `Request ${status} successfully`,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || "Failed to update IVR request",
    });
  }
};

