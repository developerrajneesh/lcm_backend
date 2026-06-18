const express = require("express");
const router = express.Router();
const { requireAdmin } = require("../middlewares/authUser.middleware");
const {
  getPublicAppSettings,
  getAdminAppSettings,
  updateAdminAppSettings,
} = require("../controllers/app-settings.controller");

router.get("/public", getPublicAppSettings);
router.get("/admin", requireAdmin, getAdminAppSettings);
router.put("/admin", requireAdmin, updateAdminAppSettings);

module.exports = router;
