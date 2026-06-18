const AppSettings = require("../model/app-settings.model");

async function getOrCreateSettings() {
  let doc = await AppSettings.findOne();
  if (!doc) {
    doc = await AppSettings.create({ iosWebPaymentOnly: false });
  }
  return doc;
}

/**
 * Public: mobile app reads iOS payment mode (no auth).
 */
async function getPublicAppSettings(req, res) {
  try {
    const doc = await getOrCreateSettings();
    return res.json({
      success: true,
      data: { iosWebPaymentOnly: !!doc.iosWebPaymentOnly },
    });
  } catch (e) {
    console.error("getPublicAppSettings:", e);
    return res.status(500).json({
      success: false,
      message: e.message || "Failed to load settings",
    });
  }
}

async function getAdminAppSettings(req, res) {
  try {
    const doc = await getOrCreateSettings();
    return res.json({
      success: true,
      data: { iosWebPaymentOnly: !!doc.iosWebPaymentOnly },
    });
  } catch (e) {
    console.error("getAdminAppSettings:", e);
    return res.status(500).json({
      success: false,
      message: e.message || "Failed to load settings",
    });
  }
}

async function updateAdminAppSettings(req, res) {
  try {
    const raw = req.body?.iosWebPaymentOnly;
    const iosWebPaymentOnly = raw === true || raw === "true" || raw === 1 || raw === "1";
    const doc = await getOrCreateSettings();
    doc.iosWebPaymentOnly = iosWebPaymentOnly;
    await doc.save();
    return res.json({
      success: true,
      data: { iosWebPaymentOnly: !!doc.iosWebPaymentOnly },
    });
  } catch (e) {
    console.error("updateAdminAppSettings:", e);
    return res.status(500).json({
      success: false,
      message: e.message || "Failed to update settings",
    });
  }
}

module.exports = {
  getPublicAppSettings,
  getAdminAppSettings,
  updateAdminAppSettings,
};
