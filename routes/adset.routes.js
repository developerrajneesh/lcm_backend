const express = require("express");
const router = express.Router();
const {
  createAdSet,
  updateAdSet,
  getAllAdSets,
  getAdSetById,
  pauseAdSet,
  activateAdSet,
  deleteAdSet,
  getTargetingSearch,
  searchAdGeolocation,
  getValidationInfo,
  getWhatsAppBusinessAccounts,
  getWhatsAppPhoneNumbers,
  verifyWhatsAppPhoneNumber,
} = require("../controllers/meta/adset.controller");

router.post("/", createAdSet);
router.patch("/:adsetId", updateAdSet);
router.get("/all", getAllAdSets);
router.get("/validation-info", getValidationInfo);
router.get("/targeting-search", getTargetingSearch);
// IMPORTANT: search-geolocation must come BEFORE /:adsetId route
// Otherwise Express will treat "search-geolocation" as an adsetId parameter
router.get("/search-geolocation", searchAdGeolocation);
router.get("/:adsetId", getAdSetById);
router.post("/:adsetId/pause", pauseAdSet);
router.post("/:adsetId/activate", activateAdSet);
router.delete("/:adsetId", deleteAdSet);

// WhatsApp Business Account routes
router.get("/whatsapp/waba", getWhatsAppBusinessAccounts);
router.get("/whatsapp/waba/:wabaId/phone-numbers", getWhatsAppPhoneNumbers);
router.post("/whatsapp/waba/verify-phone", verifyWhatsAppPhoneNumber);

module.exports = router;

