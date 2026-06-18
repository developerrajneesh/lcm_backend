const razorpay = require("razorpay");
const crypto = require("crypto");
const Subscription = require("../model/subscription.model");
const User = require("../model/user.model");
const Wallet = require("../model/wallet.model");
const { createNotification } = require("./notification.controller");
const {
  ensureDefaultPlans,
  getPlanByNumericId,
  getBillingAmount,
  monthsForBilling,
  amountsMatch,
} = require("../services/subscriptionPlan.service");

// Initialize Razorpay instance (lazy initialization)
let razorpayInstance = null;

const getRazorpayInstance = () => {
  if (!razorpayInstance) {
    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;

    if (!keyId || !keySecret) {
      console.error("❌ Razorpay credentials missing:");
      console.error("   RAZORPAY_KEY_ID:", keyId ? "✓ Set" : "✗ Missing");
      console.error("   RAZORPAY_KEY_SECRET:", keySecret ? "✓ Set" : "✗ Missing");
      throw new Error(
        "Razorpay credentials are not configured. Please set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in your .env file."
      );
    }

    // Validate key format (Razorpay keys typically start with 'rzp_' for key_id)
    if (!keyId.startsWith('rzp_')) {
      console.warn("⚠️ Warning: RAZORPAY_KEY_ID should start with 'rzp_'");
    }

    razorpayInstance = new razorpay({
      key_id: keyId,
      key_secret: keySecret,
    });
    
    console.log("✓ Razorpay instance initialized successfully");
  }
  return razorpayInstance;
};

// Create Razorpay order
exports.createOrder = async (req, res) => {
  try {
    const {
      amount,
      currency = "INR",
      planId,
      planName,
      billingCycle = "monthly",
      billingLabel,
    } = req.body;
    const userId = req.user?.id || req.body.userId;

    if (!amount || planId == null || !planName) {
      return res.status(400).json({
        success: false,
        message: "Amount, planId, and planName are required",
      });
    }

    await ensureDefaultPlans();
    const plan = await getPlanByNumericId(planId);
    if (!plan) {
      return res.status(404).json({
        success: false,
        message: "Subscription plan not found",
      });
    }
    if (!plan.active) {
      return res.status(400).json({
        success: false,
        message: "This plan is not available for purchase",
      });
    }
    if (plan.isFree || !plan.isPaid) {
      return res.status(400).json({
        success: false,
        message: "This plan does not require payment",
      });
    }

    const expected = getBillingAmount(plan, billingCycle);
    if (!amountsMatch(amount, expected)) {
      return res.status(400).json({
        success: false,
        message: "Amount does not match the selected billing cycle for this plan",
      });
    }

    // Convert amount to paise (Razorpay expects amount in smallest currency unit)
    const amountInPaise = Math.round(Number(amount) * 100);

    // Generate receipt ID (max 40 characters for Razorpay)
    const receiptId = `ORD${Date.now()}${
      userId ? userId.toString().slice(-6) : ""
    }`.slice(0, 40);

    const options = {
      amount: amountInPaise,
      currency: currency,
      receipt: receiptId,
      notes: {
        userId: userId,
        planId: String(planId),
        planName: planName,
        billingCycle: String(billingCycle),
        billingLabel: billingLabel || "",
      },
    };

    console.log(options, "optionsoptionsoptions");

    const razorpay = getRazorpayInstance();
    const order = await razorpay.orders.create(options);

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
    console.error("Error creating Razorpay order:", error);
    
    // Handle Razorpay authentication errors specifically
    if (error.statusCode === 401 || (error.error && error.error.code === 'BAD_REQUEST_ERROR')) {
      return res.status(401).json({
        success: false,
        message: "Razorpay authentication failed. Please check your API keys.",
        error: "Invalid Razorpay credentials. Ensure RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are correctly set in your .env file.",
        details: process.env.NODE_ENV === "development" ? {
          hasKeyId: !!process.env.RAZORPAY_KEY_ID,
          hasKeySecret: !!process.env.RAZORPAY_KEY_SECRET,
          keyIdLength: process.env.RAZORPAY_KEY_ID?.length || 0,
        } : undefined,
      });
    }
    
    // Handle other Razorpay API errors
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.error?.description || "Razorpay API error",
        error: error.error || error.message,
      });
    }
    
    res.status(500).json({
      success: false,
      message: "Failed to create payment order",
      error: error.message,
    });
  }
};

// Verify Razorpay payment
exports.verifyPayment = async (req, res) => {
  try {
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      planId,
      planName,
      amount,
      billingCycle = "monthly",
      billingLabel,
    } = req.body;
    const userId = req.user?.id || req.body.userId;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({
        success: false,
        message: "Payment verification data is missing",
      });
    }

    await ensureDefaultPlans();
    const plan = await getPlanByNumericId(planId);
    if (!plan) {
      return res.status(400).json({
        success: false,
        message: "Invalid plan",
      });
    }
    if (plan.isFree || !plan.isPaid) {
      return res.status(400).json({
        success: false,
        message: "This plan does not use card payment",
      });
    }
    const expected = getBillingAmount(plan, billingCycle);
    if (!amountsMatch(amount, expected)) {
      return res.status(400).json({
        success: false,
        message: "Payment amount does not match the plan and billing cycle",
      });
    }

    // Create signature
    const text = `${razorpay_order_id}|${razorpay_payment_id}`;
    const generatedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(text)
      .digest("hex");

    // Verify signature
    if (generatedSignature !== razorpay_signature) {
      return res.status(400).json({
        success: false,
        message: "Payment verification failed - Invalid signature",
      });
    }

    // Check if subscription already exists
    let subscription = await Subscription.findOne({
      razorpayPaymentId: razorpay_payment_id,
    });

    if (subscription) {
      return res.status(200).json({
        success: true,
        message: "Payment already verified",
        subscription: subscription,
      });
    }

    const addMonths = monthsForBilling(billingCycle);
    const startDate = new Date();
    const endDate = new Date(startDate);
    endDate.setMonth(endDate.getMonth() + addMonths);

    const featureKeys = Array.isArray(plan.features)
      ? plan.features.map((f) => String(f).trim()).filter(Boolean)
      : [];

    // Create subscription record
    subscription = new Subscription({
      userId: userId,
      planId: planId,
      planName: planName || plan.name,
      razorpayOrderId: razorpay_order_id,
      razorpayPaymentId: razorpay_payment_id,
      razorpaySignature: razorpay_signature,
      amount: Number(amount),
      currency: "INR",
      paymentStatus: "captured",
      subscriptionStatus: "active",
      startDate: startDate,
      endDate: endDate,
      billingCycle: String(billingCycle),
      billingLabel: billingLabel || null,
      featureKeys,
    });

    await subscription.save();

    // Check if this is the user's first payment and credit referrer if applicable
    await handleFirstPaymentReward(userId);

    // Notify user about successful payment
    try {
      await createNotification(
        userId,
        "payment_success",
        "Payment Successful",
        `Your payment of ₹${amount} for ${planName} has been processed successfully. Subscription activated!`,
        "/user/subscription",
        {
          subscriptionId: subscription._id,
          planName,
          amount,
          paymentId: razorpay_payment_id,
        }
      );
    } catch (notifError) {
      console.error("Error creating user payment notification:", notifError);
    }

    // Notify all admins about new payment
    try {
      const user = await User.findById(userId).select("name email");
      const admins = await User.find({ role: "admin" }).select("_id");
      for (const admin of admins) {
        await createNotification(
          admin._id,
          "payment_success",
          "New Payment Received",
          `${
            user?.name || user?.email || "User"
          } has made a payment of ₹${amount} for ${planName}`,
          "/admin",
          {
            userId: userId.toString(),
            userName: user?.name || "Unknown",
            userEmail: user?.email || "",
            planName,
            amount,
            subscriptionId: subscription._id,
          }
        );
      }
    } catch (notifError) {
      console.error("Error creating admin payment notifications:", notifError);
    }

    // Update user subscription status (if you have a subscription field in User model)
    // You can add this field to User model if needed
    // await User.findByIdAndUpdate(userId, {
    //   subscriptionStatus: "active",
    //   subscriptionPlan: planId,
    //   subscriptionEndDate: endDate
    // });

    res.status(200).json({
      success: true,
      message: "Payment verified and subscription activated successfully",
      subscription: {
        id: subscription._id,
        planName: subscription.planName,
        status: subscription.subscriptionStatus,
        endDate: subscription.endDate,
      },
    });
  } catch (error) {
    console.error("Error verifying payment:", error);
    res.status(500).json({
      success: false,
      message: "Failed to verify payment",
      error: error.message,
    });
  }
};

// Get payment status
exports.getPaymentStatus = async (req, res) => {
  try {
    const { paymentId } = req.params;

    if (!paymentId) {
      return res.status(400).json({
        success: false,
        message: "Payment ID is required",
      });
    }

    const razorpay = getRazorpayInstance();
    const payment = await razorpay.payments.fetch(paymentId);

    res.status(200).json({
      success: true,
      payment: {
        id: payment.id,
        status: payment.status,
        amount: payment.amount / 100, // Convert from paise to rupees
        currency: payment.currency,
        method: payment.method,
        created_at: payment.created_at,
      },
    });
  } catch (error) {
    console.error("Error fetching payment status:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch payment status",
      error: error.message,
    });
  }
};

function formatSubscriptionRow(sub) {
  return {
    id: sub._id,
    planId: sub.planId,
    planName: sub.planName,
    amount: sub.amount,
    startDate: sub.startDate,
    endDate: sub.endDate,
    paymentStatus: sub.paymentStatus,
    subscriptionStatus: sub.subscriptionStatus,
    paymentMethod: sub.paymentMethod,
    billingCycle: sub.billingCycle,
    billingLabel: sub.billingLabel,
    featureKeys: sub.featureKeys || [],
  };
}

// Get active subscriptions (user may have multiple product plans)
exports.getActiveSubscription = async (req, res) => {
  try {
    const userId = req.user?.id || req.query.userId;

    if (!userId) {
      return res.status(400).json({
        success: false,
        message: "User ID is required",
      });
    }

    const list = await Subscription.find({
      userId: userId,
      subscriptionStatus: "active",
    })
      .sort({ createdAt: -1 })
      .lean();

    const now = new Date();
    const active = [];
    for (const subscription of list) {
      const isExpired =
        subscription.endDate && new Date(subscription.endDate) < now;
      if (isExpired) {
        await Subscription.findByIdAndUpdate(subscription._id, {
          subscriptionStatus: "expired",
        });
        continue;
      }
      active.push(formatSubscriptionRow(subscription));
    }

    res.status(200).json({
      success: true,
      data: active,
      message:
        active.length === 0
          ? "No active subscription found"
          : undefined,
    });
  } catch (error) {
    console.error("Error fetching active subscription:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch active subscription",
      error: error.message,
    });
  }
};

// Get payment history
exports.getPaymentHistory = async (req, res) => {
  try {
    const userId = req.user?.id || req.query.userId;
    const filter = req.query.filter || "all"; // all, subscription, campaign, topup

    if (!userId) {
      return res.status(400).json({
        success: false,
        message: "User ID is required",
      });
    }

    // Get subscriptions
    const subscriptions = await Subscription.find({ userId })
      .sort({ createdAt: -1 })
      .lean();

    // Get wallet transactions
    const wallet = await Wallet.findOne({ userId });
    const walletTransactions = wallet?.transactions || [];

    // Combine and format payments
    const payments = [];

    // Add subscription payments
    subscriptions.forEach((sub) => {
      if (filter === "all" || filter === "subscription") {
        payments.push({
          id: sub._id.toString(),
          type: "subscription",
          amount: sub.amount,
          description: sub.planName,
          date: new Date(sub.createdAt).toLocaleDateString("en-GB", {
            day: "numeric",
            month: "short",
            year: "numeric",
          }),
          status:
            sub.paymentStatus === "captured"
              ? "completed"
              : sub.paymentStatus === "failed"
              ? "failed"
              : "pending",
          method: sub.paymentMethod
            ? sub.paymentMethod
                .replace("_", " ")
                .replace(/\b\w/g, (l) => l.toUpperCase())
            : "Razorpay",
          createdAt: sub.createdAt,
        });
      }
    });

    // Add wallet transactions
    walletTransactions.forEach((transaction) => {
      const transactionType =
        transaction.type === "credit" ? "topup" : "campaign";

      if (filter === "all" || filter === transactionType) {
        payments.push({
          id: transaction._id?.toString() || `wallet_${transaction.createdAt}`,
          type: transactionType,
          amount: transaction.amount,
          description: transaction.description,
          date: new Date(transaction.createdAt).toLocaleDateString("en-GB", {
            day: "numeric",
            month: "short",
            year: "numeric",
          }),
          status:
            transaction.status === "completed"
              ? "completed"
              : transaction.status === "failed"
              ? "failed"
              : "pending",
          method: transaction.paymentMethod
            ? transaction.paymentMethod
                .replace("_", " ")
                .replace(/\b\w/g, (l) => l.toUpperCase())
            : "Wallet",
          createdAt: transaction.createdAt,
        });
      }
    });

    // Sort by date (newest first)
    payments.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    // Calculate totals
    const totalSpent = payments
      .filter((p) => p.status === "completed" && p.type !== "topup")
      .reduce((sum, p) => sum + p.amount, 0);

    // Calculate this month's spending
    const now = new Date();
    const firstDayOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const thisMonthSpent = payments
      .filter(
        (p) =>
          p.status === "completed" &&
          p.type !== "topup" &&
          new Date(p.createdAt) >= firstDayOfMonth
      )
      .reduce((sum, p) => sum + p.amount, 0);

    res.status(200).json({
      success: true,
      data: {
        payments,
        summary: {
          totalSpent,
          thisMonthSpent,
        },
      },
    });
  } catch (error) {
    console.error("Error fetching payment history:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch payment history",
      error: error.message,
    });
  }
};

// Razorpay Webhook Handler
exports.handleWebhook = async (req, res) => {
  try {
    // Get the webhook signature from headers
    const webhookSignature = req.headers["x-razorpay-signature"];

    if (!webhookSignature) {
      console.error("Webhook signature missing");
      return res.status(400).json({
        success: false,
        message: "Webhook signature missing",
      });
    }

    // Use webhook secret for signature verification (different from API secret)
    // Get from environment variable or use the provided secret
    const webhookSecret =
      process.env.RAZORPAY_WEBHOOK_SECRET || "RvALuuZvjws3c6";

    if (!webhookSecret) {
      console.error("Razorpay webhook secret not configured");
      return res.status(500).json({
        success: false,
        message: "Webhook secret not configured",
      });
    }

    // Get the raw body if available (from middleware), otherwise stringify parsed body
    // Note: For accurate signature verification, use raw body middleware
    let webhookBody;
    if (req.rawBody) {
      webhookBody = req.rawBody;
      console.log("Using raw body for signature verification");
    } else {
      // Fallback: stringify the parsed body (may not work perfectly due to JSON formatting)
      webhookBody = JSON.stringify(req.body);
      console.log("Warning: Using stringified body (raw body not available)");
    }

    // Verify webhook signature
    const expectedSignature = crypto
      .createHmac("sha256", webhookSecret)
      .update(webhookBody)
      .digest("hex");

    console.log("Webhook signature verification:");
    console.log("Expected:", expectedSignature);
    console.log("Received:", webhookSignature);
    console.log("Webhook secret used:", webhookSecret.substring(0, 4) + "***");

    if (webhookSignature !== expectedSignature) {
      console.error("Webhook signature verification failed");
      console.error("Body length:", webhookBody.length);
      console.error("Body preview:", webhookBody.substring(0, 200));
      return res.status(400).json({
        success: false,
        message: "Invalid webhook signature",
      });
    }

    console.log("Webhook signature verified successfully!");

    const event = req.body.event;
    const payload = req.body.payload;

    console.log("Razorpay Webhook Event:", event);
    console.log("Razorpay Webhook Payload:", JSON.stringify(payload, null, 2));

    // Handle different webhook events
    switch (event) {
      case "payment.authorized":
        await handlePaymentAuthorized(payload);
        break;

      case "payment.captured":
        await handlePaymentCaptured(payload);
        break;

      case "payment.failed":
        await handlePaymentFailed(payload);
        break;

      case "order.paid":
        await handleOrderPaid(payload);
        break;

      case "payment.refunded":
        await handlePaymentRefunded(payload);
        break;

      default:
        console.log(`Unhandled webhook event: ${event}`);
    }

    // Always return 200 to acknowledge receipt
    res.status(200).json({
      success: true,
      message: "Webhook received and processed",
    });
  } catch (error) {
    console.error("Error processing webhook:", error);
    // Still return 200 to prevent Razorpay from retrying
    res.status(200).json({
      success: false,
      message: "Webhook received but processing failed",
      error: error.message,
    });
  }
};

// Handle payment authorized event
async function handlePaymentAuthorized(payload) {
  try {
    const payment = payload.payment.entity;
    const order = payload.order.entity;

    // Find or create subscription
    let subscription = await Subscription.findOne({
      razorpayOrderId: order.id,
    });

    if (!subscription) {
      // Get user ID from order notes
      const userId = order.notes?.userId;
      const planId = order.notes?.planId;
      const planName = order.notes?.planName;

      if (!userId) {
        console.error("User ID not found in order notes");
        return;
      }

      subscription = new Subscription({
        userId: userId,
        planId: planId || 0,
        planName: planName || "Unknown Plan",
        razorpayOrderId: order.id,
        razorpayPaymentId: payment.id,
        amount: payment.amount / 100, // Convert from paise to rupees
        currency: payment.currency,
        paymentStatus: "authorized",
        subscriptionStatus: "pending",
        webhookData: payload,
      });
    } else {
      subscription.paymentStatus = "authorized";
      subscription.webhookData = payload;
    }

    await subscription.save();
    console.log(`Payment authorized: ${payment.id}`);
  } catch (error) {
    console.error("Error handling payment authorized:", error);
    throw error;
  }
}

// Handle payment captured event
async function handlePaymentCaptured(payload) {
  try {
    const payment = payload.payment.entity;
    const order = payload.order.entity;

    // Find subscription
    let subscription = await Subscription.findOne({
      razorpayPaymentId: payment.id,
    });

    if (!subscription) {
      // Try to find by order ID
      subscription = await Subscription.findOne({
        razorpayOrderId: order.id,
      });
    }

    if (!subscription) {
      const userId = order.notes?.userId;
      const planId = order.notes?.planId;
      const planName = order.notes?.planName;
      const billingCycle = order.notes?.billingCycle || "monthly";

      if (!userId) {
        console.error("User ID not found in order notes");
        return;
      }

      await ensureDefaultPlans();
      const plan = await getPlanByNumericId(Number(planId));
      const addMonths = monthsForBilling(billingCycle);
      const startDate = new Date();
      const endDate = new Date(startDate);
      endDate.setMonth(endDate.getMonth() + addMonths);
      const featureKeys =
        plan && Array.isArray(plan.features)
          ? plan.features.map((f) => String(f).trim()).filter(Boolean)
          : [];

      subscription = new Subscription({
        userId: userId,
        planId: Number(planId) || 0,
        planName: planName || plan?.name || "Unknown Plan",
        razorpayOrderId: order.id,
        razorpayPaymentId: payment.id,
        razorpaySignature: payment.notes?.signature || "",
        amount: payment.amount / 100,
        currency: payment.currency,
        paymentMethod: payment.method,
        paymentStatus: "captured",
        subscriptionStatus: "active",
        startDate: startDate,
        endDate: endDate,
        billingCycle: String(billingCycle),
        billingLabel: order.notes?.billingLabel || null,
        featureKeys,
        webhookData: payload,
      });
    } else {
      subscription.paymentStatus = "captured";
      subscription.subscriptionStatus = "active";
      subscription.paymentMethod = payment.method;
      subscription.razorpayPaymentId = payment.id;

      if (!subscription.startDate) {
        subscription.startDate = new Date();
      }
      if (!subscription.endDate) {
        const billingCycle = order.notes?.billingCycle || subscription.billingCycle || "monthly";
        const addMonths = monthsForBilling(billingCycle);
        const endDate = new Date(subscription.startDate);
        endDate.setMonth(endDate.getMonth() + addMonths);
        subscription.endDate = endDate;
      }

      subscription.webhookData = payload;
    }

    await subscription.save();

    // Check if this is the user's first payment and credit referrer if applicable
    const userId = subscription.userId;
    if (userId) {
      await handleFirstPaymentReward(userId);

      // Notify user about successful payment
      try {
        await createNotification(
          userId,
          "payment_success",
          "Payment Successful",
          `Your payment of ₹${subscription.amount} for ${subscription.planName} has been processed successfully. Subscription activated!`,
          "/user/subscription",
          {
            subscriptionId: subscription._id,
            planName: subscription.planName,
            amount: subscription.amount,
            paymentId: payment.id,
          }
        );
      } catch (notifError) {
        console.error("Error creating user payment notification:", notifError);
      }

      // Notify all admins about new payment
      try {
        const user = await User.findById(userId).select("name email");
        const admins = await User.find({ role: "admin" }).select("_id");
        for (const admin of admins) {
          await createNotification(
            admin._id,
            "payment_success",
            "New Payment Received",
            `${user?.name || user?.email || "User"} has made a payment of ₹${
              subscription.amount
            } for ${subscription.planName}`,
            "/admin",
            {
              userId: userId.toString(),
              userName: user?.name || "Unknown",
              userEmail: user?.email || "",
              planName: subscription.planName,
              amount: subscription.amount,
              subscriptionId: subscription._id,
            }
          );
        }
      } catch (notifError) {
        console.error(
          "Error creating admin payment notifications:",
          notifError
        );
      }
    }

    console.log(`Payment captured and subscription activated: ${payment.id}`);
  } catch (error) {
    console.error("Error handling payment captured:", error);
    throw error;
  }
}

// Handle first payment reward for referrals
async function handleFirstPaymentReward(userId) {
  try {
    const user = await User.findById(userId);
    if (!user) {
      console.log(`User ${userId} not found for first payment reward`);
      return;
    }

    // Check if user has already made first payment
    if (user.hasMadeFirstPayment) {
      console.log(
        `User ${userId} has already made first payment, skipping referral reward`
      );
      return;
    }

    // Check if user was referred by someone
    if (!user.referredBy) {
      console.log(`User ${userId} was not referred, no reward to process`);
      return;
    }

    // Mark user as having made first payment
    user.hasMadeFirstPayment = true;
    await user.save();

    // Credit ₹101 to referrer's wallet
    const referrerId = user.referredBy;
    let referrerWallet = await Wallet.findOne({ userId: referrerId });

    if (!referrerWallet) {
      referrerWallet = new Wallet({
        userId: referrerId,
        balance: 0,
        transactions: [],
      });
    }

    // Add referral bonus transaction
    const referralTransaction = {
      type: "credit",
      amount: 101,
      description: `Referral bonus for ${
        user.name || user.email
      } - First payment completed`,
      status: "completed",
      paymentMethod: "wallet",
      referenceId: `REF_${user._id}`,
      createdAt: new Date(),
      metadata: {
        referredUserId: user._id,
        referredUserName: user.name,
        referredUserEmail: user.email,
        rewardType: "first_payment",
      },
    };

    // Update balance
    referrerWallet.balance += 101;
    referrerWallet.transactions.push(referralTransaction);
    referrerWallet.lastTransactionAt = new Date();

    await referrerWallet.save();
    console.log(
      `₹101 credited to referrer ${referrerId} for first payment of referred user ${user._id}`
    );
  } catch (error) {
    console.error("Error processing first payment reward:", error);
    // Don't throw error, just log it
  }
}

// Handle payment failed event
async function handlePaymentFailed(payload) {
  try {
    const payment = payload.payment.entity;

    let subscription = await Subscription.findOne({
      razorpayPaymentId: payment.id,
    });

    if (subscription) {
      subscription.paymentStatus = "failed";
      subscription.subscriptionStatus = "cancelled";
      subscription.webhookData = payload;
      await subscription.save();
      console.log(`Payment failed: ${payment.id}`);
    }
  } catch (error) {
    console.error("Error handling payment failed:", error);
    throw error;
  }
}

// Handle order paid event
async function handleOrderPaid(payload) {
  try {
    const order = payload.order.entity;

    // This event is similar to payment.captured
    // We'll handle it the same way
    await handlePaymentCaptured(payload);
    console.log(`Order paid: ${order.id}`);
  } catch (error) {
    console.error("Error handling order paid:", error);
    throw error;
  }
}

// Handle payment refunded event
async function handlePaymentRefunded(payload) {
  try {
    const payment = payload.payment.entity;

    let subscription = await Subscription.findOne({
      razorpayPaymentId: payment.id,
    });

    if (subscription) {
      if (payment.amount_refunded === payment.amount) {
        subscription.paymentStatus = "refunded";
        subscription.subscriptionStatus = "cancelled";
      } else {
        subscription.paymentStatus = "partially_refunded";
      }
      subscription.webhookData = payload;
      await subscription.save();
      console.log(`Payment refunded: ${payment.id}`);
    }
  } catch (error) {
    console.error("Error handling payment refunded:", error);
    throw error;
  }
}

// Admin: Assign subscription to user (without payment)
exports.assignSubscription = async (req, res) => {
  try {
    const { userId, planId, planName, amount = 0, durationMonths = 1 } = req.body;
    let adminId = req.headers["user-id"];

    // Try to get admin ID from JWT token if available
    if (!adminId && req.headers.authorization) {
      try {
        const jwt = require("jsonwebtoken");
        const token = req.headers.authorization.replace("Bearer ", "");
        const decoded = jwt.verify(token, process.env.JWT_SECRET || "your-secret-key");
        adminId = decoded.userId;
      } catch (tokenError) {
        console.error("Error decoding token:", tokenError);
      }
    }

    if (!userId || !planId || !planName) {
      return res.status(400).json({
        success: false,
        message: "userId, planId, and planName are required",
      });
    }

    // Verify admin (optional - you can add admin check middleware)
    if (adminId) {
      const admin = await User.findById(adminId);
      if (!admin || admin.role !== "admin") {
        return res.status(403).json({
          success: false,
          message: "Admin access required",
        });
      }
    }

    // Check if user exists
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    await ensureDefaultPlans();
    const planDoc = await getPlanByNumericId(planId);
    const featureKeys =
      planDoc && Array.isArray(planDoc.features)
        ? planDoc.features.map((f) => String(f).trim()).filter(Boolean)
        : [];

    await Subscription.updateMany(
      {
        userId,
        subscriptionStatus: "active",
        planId: Number(planId),
      },
      { subscriptionStatus: "expired" }
    );

    const startDate = new Date();
    const endDate = new Date(startDate);
    endDate.setMonth(endDate.getMonth() + Number(durationMonths) || 1);

    const subscription = new Subscription({
      userId: userId,
      planId: Number(planId),
      planName: planName,
      razorpayOrderId: `ADMIN_${Date.now()}_${userId}`,
      razorpayPaymentId: `ADMIN_ASSIGNED_${Date.now()}_${userId}`,
      razorpaySignature: "admin_assigned",
      amount: amount,
      currency: "INR",
      paymentStatus: "captured",
      paymentMethod: "admin_assigned",
      subscriptionStatus: "active",
      startDate: startDate,
      endDate: endDate,
      billingCycle: "admin",
      billingLabel: "Admin assigned",
      featureKeys,
      metadata: {
        assignedBy: adminId,
        assignedAt: new Date(),
        isAdminAssigned: true,
      },
    });

    await subscription.save();

    // Notify user about subscription assignment
    try {
      await createNotification(
        userId,
        "subscription_assigned",
        "Subscription Assigned",
        `Admin has assigned you ${planName} subscription. Active until ${endDate.toLocaleDateString()}.`,
        "/user/subscription",
        {
          subscriptionId: subscription._id,
          planName,
          endDate: endDate,
        }
      );
    } catch (notifError) {
      console.error("Error creating notification:", notifError);
    }

    res.status(200).json({
      success: true,
      message: "Subscription assigned successfully",
      subscription: {
        id: subscription._id,
        planName: subscription.planName,
        status: subscription.subscriptionStatus,
        endDate: subscription.endDate,
      },
    });
  } catch (error) {
    console.error("Error assigning subscription:", error);
    res.status(500).json({
      success: false,
      message: "Failed to assign subscription",
      error: error.message,
    });
  }
};

// Get subscription for a specific user (for admin)
exports.getUserSubscription = async (req, res) => {
  try {
    const { userId } = req.params;

    if (!userId) {
      return res.status(400).json({
        success: false,
        message: "User ID is required",
      });
    }

    const list = await Subscription.find({
      userId: userId,
      subscriptionStatus: "active",
    })
      .sort({ createdAt: -1 })
      .lean();

    const now = new Date();
    const active = [];
    for (const subscription of list) {
      const isExpired =
        subscription.endDate && new Date(subscription.endDate) < now;
      if (isExpired) {
        await Subscription.findByIdAndUpdate(subscription._id, {
          subscriptionStatus: "expired",
        });
        continue;
      }
      active.push(formatSubscriptionRow(subscription));
    }

    res.status(200).json({
      success: true,
      data: active,
      message:
        active.length === 0
          ? "No active subscription found"
          : undefined,
    });
  } catch (error) {
    console.error("Error fetching user subscription:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch subscription",
      error: error.message,
    });
  }
};
