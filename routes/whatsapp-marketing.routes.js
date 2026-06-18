const express = require("express");
const multer = require("multer");
const router = express.Router();
const WhatsAppMarketingService = require("../services/whatsappMarketing/WhatsAppMarketingService");
const { requireUser, optionalUser } = require("../middlewares/authUser.middleware");

const waInboxUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 16 * 1024 * 1024 },
});

function success(res, data) {
  return res.json({ success: true, data });
}

function handleError(res, error, statusCode) {
  console.error("WhatsApp Marketing Error:", error);
  const data = error.response?.data ?? null;
  const fbErr = data?.error;
  const fbCode = fbErr?.code;
  const fbMsg = fbErr?.message ? String(fbErr.message).toLowerCase() : "";

  // Meta WhatsApp Business account throttling (Graph OAuthException #80008)
  if (
    fbCode === 80008 ||
    fbMsg.includes("too many calls") ||
    fbMsg.includes("rate limit")
  ) {
    return res.status(429).json({
      success: false,
      code: "META_WHATSAPP_RATE_LIMIT",
      error:
        "Meta is temporarily limiting API calls for this WhatsApp Business account. Wait a few minutes, avoid refreshing or polling repeatedly, then try again.",
      details: data,
    });
  }

  // WhatsApp send permission — token/WABA/app linkage in Meta Business (not a backend bug)
  if (
    fbCode === 200 &&
    fbMsg.includes("necessary permission") &&
    fbMsg.includes("whatsapp business account")
  ) {
    return res.status(403).json({
      success: false,
      code: "META_WHATSAPP_SEND_PERMISSION",
      error:
        "This access token is not allowed to send WhatsApp messages for that Business Account. In Meta Business Suite: open your WhatsApp Business Account → Settings → WhatsApp Manager → linked Meta app / API access; ensure this app is connected and your token comes from Embedded Signup or a System User with whatsapp_business_messaging. Then disconnect and reconnect WhatsApp in the dashboard.",
      details: data,
    });
  }

  const resolved =
    statusCode ??
    (error.response?.status >= 400 && error.response?.status < 600
      ? error.response.status
      : 500);

  return res.status(resolved).json({
    success: false,
    error: error.message || "Internal server error",
    details: data,
  });
}

router.post("/connect", requireUser, async (req, res) => {
  try {
    const { phoneNumberId, accessToken, businessAccountId, webhookVerifyToken } = req.body || {};
    if (!phoneNumberId || !accessToken) {
      return res.status(400).json({
        success: false,
        error: "phoneNumberId and accessToken are required",
      });
    }

    const result = await WhatsAppMarketingService.connect(
      req.userId,
      phoneNumberId,
      accessToken,
      businessAccountId,
      webhookVerifyToken
    );
    return success(res, result);
  } catch (error) {
    return handleError(res, error);
  }
});

/** Embedded Signup: exchange FB code server-side, verify phone, save per-user in DB */
router.post("/embedded-connect", requireUser, async (req, res) => {
  try {
    const { code, phoneNumberId, wabaId, businessId } = req.body || {};
    if (!code || !phoneNumberId) {
      return res.status(400).json({
        success: false,
        error: "code and phoneNumberId are required",
      });
    }

    const result = await WhatsAppMarketingService.connectFromEmbeddedSignup(req.userId, {
      code,
      phoneNumberId,
      wabaId: wabaId || null,
      businessId: businessId || null,
    });
    return success(res, result);
  } catch (error) {
    return handleError(res, error);
  }
});

/** Connection status — reads only from MongoDB (WhatsappMarketingConnection) for this user */
router.get("/status", requireUser, async (req, res) => {
  try {
    const result = await WhatsAppMarketingService.getStatus(req.userId);
    return success(res, result);
  } catch (error) {
    const msg = error?.message || "";
    if (msg.includes("Database is not connected")) {
      return res.status(503).json({
        success: false,
        error: msg,
      });
    }
    return handleError(res, error);
  }
});

// Templates — JWT + optional headers; credentials resolved via MongoDB when userId present
router.get("/templates", optionalUser, async (req, res) => {
  try {
    const phoneNumberId = req.headers["whatsapp_phone_number_id"] || null;
    const accessToken = req.headers["whatsapp_access_token"] || null;
    const businessAccountId = req.headers["whatsapp_business_account_id"] || null;

    const templates = await WhatsAppMarketingService.getTemplates(
      phoneNumberId,
      accessToken,
      businessAccountId,
      req.userId || null
    );
    return success(res, templates);
  } catch (error) {
    return handleError(res, error);
  }
});

router.post("/templates", optionalUser, async (req, res) => {
  try {
    const phoneNumberId = req.headers["whatsapp_phone_number_id"] || null;
    const accessToken = req.headers["whatsapp_access_token"] || null;
    const businessAccountId = req.headers["whatsapp_business_account_id"] || null;

    const template = await WhatsAppMarketingService.createTemplate(
      req.body || {},
      phoneNumberId,
      accessToken,
      businessAccountId,
      req.userId || null
    );
    return success(res, template);
  } catch (error) {
    return handleError(res, error);
  }
});

// Contacts — per-user MongoDB (requires login JWT)
router.get("/contacts", requireUser, async (req, res) => {
  try {
    const contacts = await WhatsAppMarketingService.getContacts(req.userId);
    return success(res, contacts);
  } catch (error) {
    if (String(error.message || "").includes("Database is not connected")) {
      return res.status(503).json({ success: false, error: error.message });
    }
    if (error.message === "User authentication required") {
      return res.status(401).json({ success: false, error: error.message });
    }
    return handleError(res, error);
  }
});

router.post("/contacts/bulk", requireUser, async (req, res) => {
  try {
    const body = req.body || {};
    const rows = Array.isArray(body.contacts) ? body.contacts : Array.isArray(body.rows) ? body.rows : null;
    if (!rows) {
      return res.status(400).json({
        success: false,
        error: "Request body must include a contacts (or rows) array",
      });
    }
    const result = await WhatsAppMarketingService.importContacts(rows, req.userId);
    return success(res, result);
  } catch (error) {
    if (String(error.message || "").includes("Database is not connected")) {
      return res.status(503).json({ success: false, error: error.message });
    }
    return handleError(res, error);
  }
});

router.post("/contacts", requireUser, async (req, res) => {
  try {
    const contact = await WhatsAppMarketingService.createContact(req.body || {}, req.userId);
    return success(res, contact);
  } catch (error) {
    if (error.message === "Name and phone are required") {
      return res.status(400).json({ success: false, error: error.message });
    }
    if (error.message === "A contact with this phone number already exists") {
      return res.status(409).json({ success: false, error: error.message });
    }
    if (String(error.message || "").includes("Database is not connected")) {
      return res.status(503).json({ success: false, error: error.message });
    }
    return handleError(res, error);
  }
});

router.put("/contacts/:id", requireUser, async (req, res) => {
  try {
    const { id } = req.params;
    const contact = await WhatsAppMarketingService.updateContact(id, req.body || {}, req.userId);
    return success(res, contact);
  } catch (error) {
    if (error.message === "A contact with this phone number already exists") {
      return res.status(409).json({ success: false, error: error.message });
    }
    const status = error.message === "Contact not found" ? 404 : 500;
    return handleError(res, error, status);
  }
});

router.delete("/contacts/:id", requireUser, async (req, res) => {
  try {
    const { id } = req.params;
    const removed = await WhatsAppMarketingService.deleteContact(id, req.userId);
    return success(res, removed);
  } catch (error) {
    const status = error.message === "Contact not found" ? 404 : 500;
    return handleError(res, error, status);
  }
});

// Campaigns — per-user MongoDB
router.get("/campaigns", requireUser, async (req, res) => {
  try {
    const campaigns = await WhatsAppMarketingService.getCampaigns(req.userId);
    return success(res, campaigns);
  } catch (error) {
    if (String(error.message || "").includes("Database is not connected")) {
      return res.status(503).json({ success: false, error: error.message });
    }
    return handleError(res, error);
  }
});

router.post("/campaigns", requireUser, async (req, res) => {
  try {
    const phoneNumberId = req.headers["whatsapp_phone_number_id"] || null;
    const accessToken = req.headers["whatsapp_access_token"] || null;

    const campaign = await WhatsAppMarketingService.createCampaign(
      req.body || {}, 
      req.userId,
      phoneNumberId,
      accessToken
    );
    return success(res, campaign);
  } catch (error) {
    if (String(error.message || "").includes("Database is not connected")) {
      return res.status(503).json({ success: false, error: error.message });
    }
    return handleError(res, error);
  }
});

// Messaging
router.post("/bulk-messages", optionalUser, async (req, res) => {
  try {
    const phoneNumberId = req.headers["whatsapp_phone_number_id"] || null;
    const accessToken = req.headers["whatsapp_access_token"] || null;

    const result = await WhatsAppMarketingService.sendBulkMessage(
      req.body || {},
      phoneNumberId,
      accessToken,
      req.userId || null
    );
    return success(res, result);
  } catch (error) {
    if (error.message === "User authentication required to send to your contact list") {
      return res.status(401).json({ success: false, error: error.message });
    }
    return handleError(res, error);
  }
});

router.post("/send-template", optionalUser, async (req, res) => {
  try {
    const phoneNumberId = req.headers["whatsapp_phone_number_id"] || null;
    const accessToken = req.headers["whatsapp_access_token"] || null;

    const result = await WhatsAppMarketingService.sendTemplateMessage(
      req.body || {},
      phoneNumberId,
      accessToken,
      req.userId || null
    );
    return success(res, result);
  } catch (error) {
    return handleError(res, error);
  }
});

// Conversations (optional JWT enriches names from saved contacts)
/** Stream inbound WhatsApp media (Graph). JWT required; media must belong to one of the user’s conversations. */
router.get("/media/:mediaId", requireUser, async (req, res) => {
  try {
    const { mediaId } = req.params;
    if (!mediaId || !String(mediaId).trim()) {
      return res.status(400).json({ success: false, error: "mediaId is required" });
    }
    await WhatsAppMarketingService.pipeInboundMediaToResponse(
      req.userId,
      String(mediaId).trim(),
      res
    );
  } catch (error) {
    const msg = error?.message || "";
    if (msg === "Media not found") {
      return res.status(404).json({ success: false, error: msg });
    }
    if (msg.includes("not connected") || msg.includes("access token")) {
      return res.status(400).json({ success: false, error: msg });
    }
    return handleError(res, error);
  }
});

router.get("/conversations", optionalUser, async (req, res) => {
  try {
    const conversations = await WhatsAppMarketingService.getConversations(req.userId || null);
    return success(res, conversations);
  } catch (error) {
    return handleError(res, error);
  }
});

router.get("/conversations/:id", optionalUser, async (req, res) => {
  try {
    const { id } = req.params;
    const conversation = await WhatsAppMarketingService.getConversationById(id, req.userId || null);
    return success(res, conversation);
  } catch (error) {
    const status = error.message === "Conversation not found" ? 404 : 500;
    return handleError(res, error, status);
  }
});

router.post("/conversations/:id/reply", optionalUser, async (req, res) => {
  try {
    const { id } = req.params;
    const { message } = req.body || {};
    if (!message) {
      return res.status(400).json({ success: false, error: "Message is required" });
    }

    const phoneNumberId = req.headers["whatsapp_phone_number_id"] || null;
    const accessToken = req.headers["whatsapp_access_token"] || null;

    const result = await WhatsAppMarketingService.replyToConversation(
      id,
      message,
      phoneNumberId,
      accessToken,
      req.userId || null
    );
    return success(res, result);
  } catch (error) {
    const status = error.message === "Conversation not found" ? 404 : 500;
    return handleError(res, error, status);
  }
});

router.post(
  "/conversations/:id/reply-media",
  optionalUser,
  (req, res, next) => {
    waInboxUpload.single("file")(req, res, (err) => {
      if (err) {
        if (err.code === "LIMIT_FILE_SIZE") {
          return res.status(400).json({
            success: false,
            error: "File too large (max 16 MB)",
          });
        }
        return handleError(res, err);
      }
      next();
    });
  },
  async (req, res) => {
    try {
      const { id } = req.params;
      if (!req.file?.buffer) {
        return res.status(400).json({ success: false, error: "file is required" });
      }
      const caption =
        req.body?.caption != null && String(req.body.caption).trim()
          ? String(req.body.caption).trim()
          : "";
      const phoneNumberId = req.headers["whatsapp_phone_number_id"] || null;
      const accessToken = req.headers["whatsapp_access_token"] || null;

      const result = await WhatsAppMarketingService.replyToConversationWithMedia(
        id,
        {
          buffer: req.file.buffer,
          mimetype: req.file.mimetype,
          originalname: req.file.originalname,
        },
        caption,
        phoneNumberId,
        accessToken,
        req.userId || null
      );
      return success(res, result);
    } catch (error) {
      const status = error.message === "Conversation not found" ? 404 : 500;
      return handleError(res, error, status);
    }
  }
);

module.exports = router;


