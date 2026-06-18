const SubscriptionPlan = require("../model/subscription-plan.model");

const BILLING_MONTHS = {
  monthly: 1,
  quarterly: 3,
  halfYearly: 6,
  yearly: 12,
};

const DEFAULT_PLANS = [
  {
    planId: 1,
    name: "Meta Ads Management",
    regularPrice: 1999,
    earlyBirdPrice: 1999,
    discount: 0,
    period: "month",
    billingPrices: {
      monthly: 1999,
      quarterly: Math.round(1999 * 3 * 0.9),
      halfYearly: Math.round(1999 * 6 * 0.85),
      yearly: Math.round(1999 * 12 * 0.8),
    },
    features: ["meta-ads", "creative-workshop"],
    bullets: [
      "Facebook & Instagram ads setup & management",
      "Unlimited campaigns creation",
      "Advanced audience targeting",
      "Leads & sales focused ads strategy",
      "Regular optimization for better results",
      "Performance monitoring & reporting",
      "Best for brand awareness + lead generation",
    ],
    popular: false,
    isPaid: true,
    isFree: false,
    displayOrder: 1,
    active: true,
  },
  {
    planId: 2,
    name: "WhatsApp Marketing",
    regularPrice: 1299,
    earlyBirdPrice: 1299,
    discount: 0,
    period: "month",
    billingPrices: {
      monthly: 1299,
      quarterly: 1299 * 3,
      halfYearly: 1299 * 6,
      yearly: 1299 * 12,
    },
    features: ["whatsapp-marketing", "creative-workshop"],
    bullets: [
      "Bulk WhatsApp campaign setup",
      "Ready-made message templates available",
      "₹0.95 per message sending cost",
      "Priority customer support",
      "High open rate marketing (~90%+)",
      "Direct customer engagement",
      "Fastest customer communication channel",
    ],
    popular: false,
    isPaid: true,
    isFree: false,
    displayOrder: 2,
    active: true,
  },
  {
    planId: 3,
    name: "IVR Voice Call Campaign",
    regularPrice: 499,
    earlyBirdPrice: 499,
    discount: 0,
    period: "month",
    billingPrices: {
      monthly: 499,
      quarterly: 499 * 3,
      halfYearly: 499 * 6,
      yearly: 499 * 12,
    },
    features: ["ivr-campaign", "creative-workshop"],
    bullets: [
      "Automated promotional voice calls",
      "Mass awareness campaigns",
      "Custom voice message support",
      "Customer engagement & feedback option",
      "Political / business promotions possible",
      "Voice marketing se strong impact padta hai",
    ],
    popular: false,
    isPaid: true,
    isFree: false,
    displayOrder: 3,
    active: true,
  },
  {
    planId: 4,
    name: "Creative Designing",
    regularPrice: 0,
    earlyBirdPrice: 0,
    discount: 0,
    period: "project",
    billingPrices: {},
    features: ["creative-workshop"],
    bullets: [
      "Ads & social media creatives",
      "Promotional banners & posters",
      "Campaign-ready professional designs",
      "Brand consistency maintained",
      "Conversion-focused creatives",
      "Creative designing included for free",
    ],
    popular: false,
    isPaid: false,
    isFree: true,
    displayOrder: 4,
    active: true,
  },
];

function getBillingAmount(plan, billingKey = "monthly") {
  if (!plan || plan.isFree || !plan.isPaid) return 0;
  const bp = plan.billingPrices || {};
  if (bp[billingKey] != null && !Number.isNaN(Number(bp[billingKey]))) {
    return Number(bp[billingKey]);
  }
  if (plan.earlyBirdPrice != null) return Number(plan.earlyBirdPrice);
  return Number(plan.regularPrice) || 0;
}

function monthsForBilling(billingKey) {
  return BILLING_MONTHS[billingKey] || 1;
}

function amountsMatch(clientAmount, expected, tolerance = 1.01) {
  const a = Number(clientAmount);
  const e = Number(expected);
  if (Number.isNaN(a) || Number.isNaN(e)) return false;
  return Math.abs(a - e) <= tolerance;
}

function planToPublicJSON(plan) {
  if (!plan) return null;
  const o = plan.toObject ? plan.toObject() : { ...plan };
  return {
    id: o.planId,
    planId: o.planId,
    name: o.name,
    regularPrice: o.regularPrice,
    earlyBirdPrice: o.earlyBirdPrice,
    discount: o.discount,
    period: o.period,
    billingPrices: o.billingPrices || {},
    features: o.features || [],
    bullets: o.bullets && o.bullets.length ? o.bullets : o.features || [],
    popular: !!o.popular,
    isPaid: !!o.isPaid,
    isFree: !!o.isFree,
    displayOrder: o.displayOrder ?? 0,
  };
}

async function ensureDefaultPlans() {
  for (const plan of DEFAULT_PLANS) {
    await SubscriptionPlan.findOneAndUpdate(
      { planId: plan.planId },
      { $set: plan },
      { upsert: true, new: true }
    );
  }
  console.log("✓ Synced default subscription plans");
}

async function getPlanByNumericId(planId) {
  return SubscriptionPlan.findOne({ planId: Number(planId) }).lean();
}

module.exports = {
  BILLING_MONTHS,
  DEFAULT_PLANS,
  getBillingAmount,
  monthsForBilling,
  amountsMatch,
  planToPublicJSON,
  ensureDefaultPlans,
  getPlanByNumericId,
};
