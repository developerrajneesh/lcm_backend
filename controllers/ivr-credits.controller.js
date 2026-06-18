const razorpay = require("razorpay");
const crypto = require("crypto");
const IvrCredits = require("../model/ivr-credits.model");
const IvrRequest = require("../model/ivr-request.model");
const User = require("../model/user.model");

// Initialize Razorpay instance
let razorpayInstance = null;

const getRazorpayInstance = () => {
  if (!razorpayInstance) {
    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;

    if (!keyId || !keySecret) {
      throw new Error("Razorpay credentials are not configured");
    }

    razorpayInstance = new razorpay({
      key_id: keyId,
      key_secret: keySecret,
    });
  }
  return razorpayInstance;
};

// Create Razorpay order for IVR credits
exports.createOrder = async (req, res) => {
  try {
    const userId = req.headers["user-id"];
    const { amount, credits, ivrType, ivrRequestId } = req.body;

    if (!userId) {
      return res.status(401).json({
        success: false,
        error: "User ID is required",
      });
    }

    if (!amount || !credits || !ivrType || !ivrRequestId) {
      return res.status(400).json({
        success: false,
        error: "Amount, credits, IVR type, and IVR request ID are required",
      });
    }

    if (credits < 5000) {
      return res.status(400).json({
        success: false,
        error: "Minimum 5000 credits required",
      });
    }

    // Validate IVR type
    if (!["15s", "30s"].includes(ivrType)) {
      return res.status(400).json({
        success: false,
        error: "Invalid IVR type. Must be 15s or 30s",
      });
    }

    // Calculate price per credit
    const pricePerCredit = ivrType === "30s" ? 0.24 : 0.15;
    const calculatedAmount = pricePerCredit * credits;

    // Verify amount matches
    if (Math.abs(amount - calculatedAmount) > 0.01) {
      return res.status(400).json({
        success: false,
        error: "Amount mismatch. Please recalculate.",
      });
    }

    // Verify IVR request exists and belongs to user
    const ivrRequest = await IvrRequest.findById(ivrRequestId);
    if (!ivrRequest) {
      return res.status(404).json({
        success: false,
        error: "IVR request not found",
      });
    }

    if (String(ivrRequest.userId) !== userId) {
      return res.status(403).json({
        success: false,
        error: "Unauthorized access to IVR request",
      });
    }

    // Convert amount to paise (Razorpay expects amount in smallest currency unit)
    const amountInPaise = Math.round(amount * 100);

    // Generate receipt ID
    const receiptId = `IVR_${Date.now()}_${userId.toString().slice(-6)}`.slice(0, 40);

    const options = {
      amount: amountInPaise,
      currency: "INR",
      receipt: receiptId,
      notes: {
        userId: userId,
        credits: credits.toString(),
        ivrType: ivrType,
        ivrRequestId: ivrRequestId.toString(),
        type: "ivr_credits",
      },
    };

    const razorpay = getRazorpayInstance();
    const order = await razorpay.orders.create(options);

    // Create pending credit record
    const creditRecord = new IvrCredits({
      userId,
      ivrRequestId,
      ivrType,
      credits,
      pricePerCredit,
      totalAmount: amount,
      razorpayOrderId: order.id,
      paymentStatus: "pending",
    });

    await creditRecord.save();

    res.status(200).json({
      success: true,
      order: {
        id: order.id,
        amount: order.amount,
        currency: order.currency,
        receipt: order.receipt,
      },
      keyId: process.env.RAZORPAY_KEY_ID,
    });
  } catch (error) {
    console.error("Error creating IVR credits order:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to create payment order",
    });
  }
};

// Verify Razorpay payment for IVR credits
exports.verifyPayment = async (req, res) => {
  try {
    const userId = req.headers["user-id"];
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      credits,
      ivrType,
      ivrRequestId,
      amount,
    } = req.body;

    if (!userId) {
      return res.status(401).json({
        success: false,
        error: "User ID is required",
      });
    }

    // Verify payment signature
    const razorpay = getRazorpayInstance();
    const text = `${razorpay_order_id}|${razorpay_payment_id}`;
    const generatedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(text)
      .digest("hex");

    if (generatedSignature !== razorpay_signature) {
      return res.status(400).json({
        success: false,
        error: "Invalid payment signature",
      });
    }

    // Find the credit record
    const creditRecord = await IvrCredits.findOne({
      razorpayOrderId: razorpay_order_id,
      userId: userId,
    });

    if (!creditRecord) {
      return res.status(404).json({
        success: false,
        error: "Credit record not found",
      });
    }

    if (creditRecord.paymentStatus === "completed") {
      return res.status(400).json({
        success: false,
        error: "Payment already processed",
      });
    }

    // Update credit record
    creditRecord.razorpayPaymentId = razorpay_payment_id;
    creditRecord.paymentStatus = "completed";
    creditRecord.paymentDate = new Date();
    await creditRecord.save();

    res.status(200).json({
      success: true,
      message: "Payment verified successfully",
      data: creditRecord,
    });
  } catch (error) {
    console.error("Error verifying IVR credits payment:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to verify payment",
    });
  }
};

// Get all IVR credits purchases (Admin only)
exports.getAllCreditsPurchases = async (req, res) => {
  try {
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

    const purchases = await IvrCredits.find({ paymentStatus: "completed" })
      .populate("userId", "name email profileImage")
      .populate("ivrRequestId", "fullName companyName accountUserId")
      .sort({ createdAt: -1 });

    res.json({
      success: true,
      data: purchases,
    });
  } catch (error) {
    console.error("Error fetching IVR credits purchases:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch credits purchases",
    });
  }
};

// Get user's IVR credits purchases
exports.getUserCreditsPurchases = async (req, res) => {
  try {
    const userId = req.headers["user-id"];

    if (!userId) {
      return res.status(401).json({
        success: false,
        error: "User ID is required",
      });
    }

    const purchases = await IvrCredits.find({
      userId: userId,
      paymentStatus: "completed",
    })
      .populate("ivrRequestId", "fullName companyName accountUserId")
      .sort({ createdAt: -1 });

    res.json({
      success: true,
      data: purchases,
    });
  } catch (error) {
    console.error("Error fetching user IVR credits purchases:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch credits purchases",
    });
  }
};

