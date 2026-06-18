const UgcRequest = require("../model/ugcRequest.model");
const User = require("../model/user.model");
const mongoose = require("mongoose");
const { createNotification } = require("./notification.controller");

// Create a new UGC request
exports.createUgcRequest = async (req, res) => {
  try {
    let userId = req.headers["user-id"] || req.body.userId;
    
    // Validate userId
    if (!userId) {
      return res.status(400).json({
        success: false,
        message: "User ID is required",
      });
    }
    
    // Convert to ObjectId if it's a string
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid user ID format",
      });
    }
    
    userId = new mongoose.Types.ObjectId(userId);
    
    const {
      fullName,
      phoneNumber,
      whatsappNumber,
      email,
      numberOfVideos,
      languagePreference,
      companyBrandName,
      additionalRequirements,
    } = req.body;

    // Validate required fields
    if (!fullName || !phoneNumber || !whatsappNumber || !email || !numberOfVideos || !languagePreference) {
      return res.status(400).json({
        success: false,
        message: "All required fields must be provided",
      });
    }

    // Create new UGC request
    const ugcRequest = new UgcRequest({
      userId,
      fullName,
      phoneNumber,
      whatsappNumber,
      email,
      numberOfVideos,
      languagePreference,
      companyBrandName: companyBrandName || "",
      additionalRequirements: additionalRequirements || "",
      status: "pending",
    });

    await ugcRequest.save();

    // Notify all admins about new UGC request
    try {
      const admins = await User.find({ role: "admin" }).select("_id");
      for (const admin of admins) {
        await createNotification(
          admin._id,
          "ugc_request_created",
          "New UGC Video Request",
          `${fullName} has submitted a new UGC video request for ${numberOfVideos} video(s)`,
          "/admin/ugc-requests",
          {
            requestId: ugcRequest._id,
            userId: userId.toString(),
            userName: fullName,
            numberOfVideos,
          }
        );
      }
    } catch (notifError) {
      console.error("Error creating admin notifications:", notifError);
      // Don't fail the request creation if notification fails
    }

    res.status(201).json({
      success: true,
      message: "UGC request submitted successfully",
      data: ugcRequest,
    });
  } catch (error) {
    console.error("Error creating UGC request:", error);
    res.status(500).json({
      success: false,
      message: "Failed to create UGC request",
      error: error.message,
    });
  }
};

// Get user's UGC requests
exports.getUserUgcRequests = async (req, res) => {
  try {
    let userId = req.headers["user-id"] || req.params.userId;

    if (!userId) {
      return res.status(400).json({
        success: false,
        message: "User ID is required",
      });
    }

    // Convert to ObjectId if it's a string
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid user ID format",
      });
    }
    
    userId = new mongoose.Types.ObjectId(userId);

    const requests = await UgcRequest.find({ userId })
      .sort({ createdAt: -1 })
      .select("-__v");

    res.status(200).json({
      success: true,
      data: requests,
    });
  } catch (error) {
    console.error("Error fetching user UGC requests:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch UGC requests",
      error: error.message,
    });
  }
};

// Get all UGC requests (Admin)
exports.getAllUgcRequests = async (req, res) => {
  try {
    const adminId = req.headers["user-id"];
    if (adminId) {
      const admin = await User.findById(adminId);
      if (!admin || admin.role !== "admin") {
        return res.status(403).json({
          success: false,
          message: "Access denied. Admin privileges required.",
        });
      }
    }

    const { status, page = 1, limit = 10 } = req.query;
    const query = status ? { status } : {};

    const requests = await UgcRequest.find(query)
      .populate("userId", "name email profileImage")
      .sort({ createdAt: -1 })
      .limit(limit * 1)
      .skip((page - 1) * limit)
      .select("-__v");

    const total = await UgcRequest.countDocuments(query);

    res.status(200).json({
      success: true,
      data: requests,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error("Error fetching all UGC requests:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch UGC requests",
      error: error.message,
    });
  }
};

// Get single UGC request by ID
exports.getUgcRequestById = async (req, res) => {
  try {
    const { id } = req.params;

    const request = await UgcRequest.findById(id)
      .populate("userId", "name email profileImage")
      .select("-__v");

    if (!request) {
      return res.status(404).json({
        success: false,
        message: "UGC request not found",
      });
    }

    res.status(200).json({
      success: true,
      data: request,
    });
  } catch (error) {
    console.error("Error fetching UGC request:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch UGC request",
      error: error.message,
    });
  }
};

// Update UGC request status (Admin)
exports.updateUgcRequestStatus = async (req, res) => {
  try {
    const adminId = req.headers["user-id"];
    if (adminId) {
      const admin = await User.findById(adminId);
      if (!admin || admin.role !== "admin") {
        return res.status(403).json({
          success: false,
          message: "Access denied. Admin privileges required.",
        });
      }
    }

    const { id } = req.params;
    const { status, adminNotes } = req.body;

    if (!status || !["pending", "in_progress", "completed", "cancelled"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Valid status is required",
      });
    }

    const request = await UgcRequest.findById(id);

    if (!request) {
      return res.status(404).json({
        success: false,
        message: "UGC request not found",
      });
    }

    // Get userId before updating (in case it's an ObjectId)
    const userId = request.userId.toString ? request.userId.toString() : request.userId;

    request.status = status;
    if (adminNotes !== undefined) {
      request.adminNotes = adminNotes;
    }
    request.updatedAt = new Date();

    await request.save();

    // Notify user about status update
    try {
      const statusMessages = {
        pending: "Your UGC video request is pending review",
        in_progress: "Your UGC video request is now in progress",
        completed: "Your UGC video request has been completed",
        cancelled: "Your UGC video request has been cancelled",
      };

      console.log(`📧 Creating notification for user ${userId} about status update: ${status}`);
      
      await createNotification(
        userId,
        "ugc_request_status_updated",
        "UGC Request Status Updated",
        statusMessages[status] || "Your UGC video request status has been updated",
        "/user/ugc-pro-video",
        {
          requestId: request._id.toString(),
          status,
          adminNotes: adminNotes || "",
        }
      );
      
      console.log(`✅ Notification created and emitted for user ${userId}`);
    } catch (notifError) {
      console.error("❌ Error creating user notification:", notifError);
      // Don't fail the status update if notification fails
    }

    res.status(200).json({
      success: true,
      message: "UGC request status updated successfully",
      data: request,
    });
  } catch (error) {
    console.error("Error updating UGC request status:", error);
    res.status(500).json({
      success: false,
      message: "Failed to update UGC request status",
      error: error.message,
    });
  }
};

