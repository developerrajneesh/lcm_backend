// File: routes/campaignRoutes.js
const express = require("express");
const router = express.Router();
const {
  createCampaign,
  editCampaign,
  pauseCampaign,
  activateCampaign,
  deleteCampaign,
  getAllCampaigns,
  getCampaignById,
  getAdAccounts,
  getAdAccountDetails,
  getAdAccountFunds,
  getAdAccountInsights,
} = require("../controllers/meta/campaign.controller");

router.post("/", createCampaign);
router.patch("/:campaignId", editCampaign);
router.post("/:campaignId/pause", pauseCampaign);
router.post("/:campaignId/activate", activateCampaign);
router.delete("/:campaignId", deleteCampaign);
router.get("/all", getAllCampaigns); // Pass adAccountId as query param
router.get("/account/:adAccountId", getAdAccountDetails); // Get detailed account info - must come before /:campaignId
router.get("/account/:adAccountId/funds", getAdAccountFunds); // Get available funds - must come before /:campaignId
router.get("/insights", getAdAccountInsights); // Ad account insights (summary / timeseries / campaign level)
router.get("/:campaignId", getCampaignById);
router.get("/", getAdAccounts); // Get all ad accounts for logged-in user

module.exports = router;
