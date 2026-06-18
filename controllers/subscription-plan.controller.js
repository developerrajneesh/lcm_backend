const SubscriptionPlan = require("../model/subscription-plan.model");
const {
  planToPublicJSON,
  ensureDefaultPlans,
  DEFAULT_PLANS,
} = require("../services/subscriptionPlan.service");

exports.listPublicPlans = async (req, res) => {
  try {
    await ensureDefaultPlans();
    const plans = await SubscriptionPlan.find({ active: true })
      .sort({ displayOrder: 1, planId: 1 })
      .lean();
    res.status(200).json({
      success: true,
      data: plans.map((p) => planToPublicJSON(p)),
    });
  } catch (error) {
    console.error("listPublicPlans:", error);
    res.status(500).json({
      success: false,
      message: "Failed to load plans",
      error: error.message,
    });
  }
};

exports.listAdminPlans = async (req, res) => {
  try {
    await ensureDefaultPlans();
    const plans = await SubscriptionPlan.find({})
      .sort({ displayOrder: 1, planId: 1 })
      .lean();
    res.status(200).json({ success: true, data: plans });
  } catch (error) {
    console.error("listAdminPlans:", error);
    res.status(500).json({
      success: false,
      message: "Failed to load plans",
      error: error.message,
    });
  }
};

exports.createPlan = async (req, res) => {
  try {
    const body = req.body || {};
    const planId = Number(body.planId);
    if (!planId || Number.isNaN(planId)) {
      return res.status(400).json({
        success: false,
        message: "Valid numeric planId is required",
      });
    }
    const exists = await SubscriptionPlan.findOne({ planId });
    if (exists) {
      return res.status(409).json({
        success: false,
        message: "A plan with this planId already exists",
      });
    }
    const doc = await SubscriptionPlan.create({
      planId,
      name: String(body.name || "").trim() || `Plan ${planId}`,
      regularPrice: Number(body.regularPrice) || 0,
      earlyBirdPrice: Number(body.earlyBirdPrice ?? body.regularPrice) || 0,
      discount: Number(body.discount) || 0,
      period: body.period || "month",
      billingPrices: body.billingPrices || {},
      features: Array.isArray(body.features)
        ? body.features.map((f) => String(f).trim()).filter(Boolean)
        : [],
      bullets: Array.isArray(body.bullets)
        ? body.bullets.map((f) => String(f).trim()).filter(Boolean)
        : [],
      popular: !!body.popular,
      isPaid: body.isPaid !== false,
      isFree: !!body.isFree,
      displayOrder: Number(body.displayOrder) || planId,
      active: body.active !== false,
    });
    res.status(201).json({ success: true, data: doc });
  } catch (error) {
    console.error("createPlan:", error);
    res.status(500).json({
      success: false,
      message: "Failed to create plan",
      error: error.message,
    });
  }
};

exports.updatePlan = async (req, res) => {
  try {
    const planId = Number(req.params.planId);
    if (!planId || Number.isNaN(planId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid planId",
      });
    }
    const body = req.body || {};
    const update = {};
    if (body.name != null) update.name = String(body.name).trim();
    if (body.regularPrice != null) update.regularPrice = Number(body.regularPrice);
    if (body.earlyBirdPrice != null) update.earlyBirdPrice = Number(body.earlyBirdPrice);
    if (body.discount != null) update.discount = Number(body.discount);
    if (body.period != null) update.period = body.period;
    if (body.billingPrices != null) update.billingPrices = body.billingPrices;
    if (body.features != null) {
      update.features = Array.isArray(body.features)
        ? body.features.map((f) => String(f).trim()).filter(Boolean)
        : [];
    }
    if (body.bullets != null) {
      update.bullets = Array.isArray(body.bullets)
        ? body.bullets.map((f) => String(f).trim()).filter(Boolean)
        : [];
    }
    if (body.popular != null) update.popular = !!body.popular;
    if (body.isPaid != null) update.isPaid = !!body.isPaid;
    if (body.isFree != null) update.isFree = !!body.isFree;
    if (body.displayOrder != null) update.displayOrder = Number(body.displayOrder);
    if (body.active != null) update.active = !!body.active;

    const doc = await SubscriptionPlan.findOneAndUpdate(
      { planId },
      { $set: update },
      { new: true, runValidators: true }
    );
    if (!doc) {
      return res.status(404).json({
        success: false,
        message: "Plan not found",
      });
    }
    res.status(200).json({ success: true, data: doc });
  } catch (error) {
    console.error("updatePlan:", error);
    res.status(500).json({
      success: false,
      message: "Failed to update plan",
      error: error.message,
    });
  }
};

exports.deletePlan = async (req, res) => {
  try {
    const planId = Number(req.params.planId);
    if ([1, 2, 3, 4].includes(planId)) {
      return res.status(400).json({
        success: false,
        message: "Cannot delete built-in default plan ids 1–4. Deactivate instead.",
      });
    }
    const result = await SubscriptionPlan.deleteOne({ planId });
    if (result.deletedCount === 0) {
      return res.status(404).json({
        success: false,
        message: "Plan not found",
      });
    }
    res.status(200).json({ success: true, message: "Plan deleted" });
  } catch (error) {
    console.error("deletePlan:", error);
    res.status(500).json({
      success: false,
      message: "Failed to delete plan",
      error: error.message,
    });
  }
};

/** Dev-only: reset plans to dashboard defaults */
exports.reseedDefaults = async (req, res) => {
  try {
    if (process.env.NODE_ENV === "production") {
      return res.status(403).json({
        success: false,
        message: "Not available in production",
      });
    }
    await SubscriptionPlan.deleteMany({});
    await SubscriptionPlan.insertMany(DEFAULT_PLANS);
    res.status(200).json({ success: true, message: "Reseeded default plans" });
  } catch (error) {
    console.error("reseedDefaults:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
