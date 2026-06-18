const axios = require("axios");
const crypto = require("crypto");
const FormData = require("form-data");
const mongoose = require("mongoose");
const { v4: uuidv4 } = require("uuid");
const WhatsappMarketingConnection = require("../../model/whatsapp-marketing-connection.model");
const WhatsappMarketingContact = require("../../model/whatsapp-marketing-contact.model");
const WhatsappMarketingCampaign = require("../../model/whatsapp-marketing-campaign.model");
const WhatsappMarketingConversation = require("../../model/whatsapp-marketing-conversation.model");

/**
 * WhatsApp Marketing Service using Meta WhatsApp Business Cloud API.
 *
 * Per-user connection is stored in MongoDB (WhatsappMarketingConnection) when userId is provided.
 * In-memory this.connection is still used as fallback when MongoDB is unavailable or userId is omitted.
 */
class WhatsAppMarketingService {
  constructor() {
    this.baseURL = "https://graph.facebook.com/v18.0";

    this.connection = {
      connected: false,
      phoneNumberId: null,
      accessToken: null,
      businessAccountId: null,
      webhookVerifyToken: null,
      phoneNumber: null,
      verifiedName: null,
    };

    /** Legacy in-memory fallback (webhook name lookup only if DB empty / no user match) */
    this.contacts = [];
    this.campaigns = [];
    this.conversations = [];
  }

  _mongoReady() {
    return mongoose.connection.readyState === 1;
  }

  /** Logs JSON body sent to Graph `/{phone-number-id}/messages` (never logs tokens). Off if WHATSAPP_LOG_SEND_PAYLOAD=0|false|no */
  _logWhatsappSendPayload(label, graphPhoneNumberId, payload) {
    const off = String(process.env.WHATSAPP_LOG_SEND_PAYLOAD || "").match(
      /^(0|false|no)$/i
    );
    if (off) return;
    try {
      const path = `/${graphPhoneNumberId}/messages`;
      console.log(
        `[WhatsAppMarketing] ${label} POST ${this.baseURL}${path}`,
        JSON.stringify(
          {
            graphPhoneNumberId: String(graphPhoneNumberId),
            payload,
          },
          null,
          2
        )
      );
    } catch {
      console.log(
        "[WhatsAppMarketing]",
        label,
        "graphPhoneNumberId=",
        graphPhoneNumberId,
        "payload=",
        payload
      );
    }
  }

  _requireDb() {
    if (!this._mongoReady()) {
      throw new Error("Database is not connected");
    }
  }

  _contactDocToClient(doc) {
    const d = doc.toObject ? doc.toObject() : doc;
    return {
      id: d.publicId,
      name: d.name || "",
      phone: d.phone || "",
      email: d.email || "",
      status: d.status || "Active",
      lastContact:
        d.lastContact instanceof Date
          ? d.lastContact.toISOString()
          : d.lastContact || new Date().toISOString(),
      company: d.company || "",
      tags: Array.isArray(d.tags) ? d.tags : [],
      notes: d.notes || "",
    };
  }

  _campaignDocToClient(doc) {
    const d = doc.toObject ? doc.toObject() : doc;
    const created = d.createdAt instanceof Date ? d.createdAt.toISOString() : new Date().toISOString();
    return {
      id: d.publicId,
      name: d.name || "Untitled Campaign",
      status: d.status || "Active",
      recipients: d.recipients ?? 0,
      sent: d.sent ?? 0,
      opened: d.opened ?? 0,
      createdAt: created,
      template: d.template ?? null,
      contactList: d.contactList || "all",
      description: d.description || "",
      scheduleDate: d.scheduleDate ?? null,
      scheduleTime: d.scheduleTime ?? null,
      failed: d.failed ?? 0,
      errors: d.errors || [],
    };
  }

  _toObjectId(userId) {
    if (!userId) return null;
    if (userId instanceof mongoose.Types.ObjectId) return userId;
    if (mongoose.Types.ObjectId.isValid(String(userId))) {
      return new mongoose.Types.ObjectId(String(userId));
    }
    return null;
  }

  _conversationDocToClient(doc) {
    const d = doc.toObject ? doc.toObject() : doc;
    const ts =
      d.lastMessageAt instanceof Date
        ? d.lastMessageAt.toISOString()
        : d.lastMessageAt || new Date().toISOString();
    let uc = Math.max(0, Number(d.unreadCount) || 0);
    if (uc === 0 && d.unread) uc = 1;
    const out = {
      id: d.publicId,
      name: d.name || "",
      phone: d.phone,
      lastMessage: d.lastMessage || "",
      timestamp: ts,
      unread: uc > 0,
      unreadCount: uc,
      messages: Array.isArray(d.messages) ? [...d.messages] : [],
    };
    if (d.phoneNumberId) out.phoneNumberId = d.phoneNumberId;
    if (d.lastSentBy) out.lastSentBy = d.lastSentBy;
    return out;
  }

  async _enrichConversationClient(conv, userId) {
    const contactList = await this._contactLookupList(userId);
    const contact = contactList.find((c) => {
      const cPhone = String(c.phone || "").replace(/[\s+]/g, "");
      const convPhone = String(conv.phone || "").replace(/[\s+]/g, "");
      return (
        cPhone === convPhone ||
        convPhone.endsWith(cPhone) ||
        cPhone.endsWith(convPhone)
      );
    });

    const enriched = {
      ...conv,
      name: contact?.name || conv.name,
      email: contact?.email,
      company: contact?.company,
    };

    if (Array.isArray(enriched.messages)) {
      enriched.messages.sort(
        (a, b) => new Date(a.timestamp || 0) - new Date(b.timestamp || 0)
      );
    }

    return enriched;
  }

  _emitWhatsappInboxEvent(userId, payload) {
    try {
      const ioRef = typeof global !== "undefined" ? global.io : null;
      if (!ioRef || userId == null || userId === "") return;
      const room =
        typeof userId === "object" && userId !== null && typeof userId.toString === "function"
          ? String(userId.toString()).trim()
          : String(userId).trim();
      if (!room) return;
      ioRef.to(room).emit("whatsapp_inbox_event", payload);
    } catch (e) {
      console.error("WhatsApp inbox socket emit failed:", e);
    }
  }

  /**
   * Map Meta webhook `messages[]` item to fields we persist and show in inbox.
   */
  _extractInboundPayload(message) {
    const messageId = message?.id;
    const timestampRaw = message?.timestamp;
    const kind = String(message?.type || "text").toLowerCase();

    if (kind === "text") {
      const body = message?.text?.body || "";
      return {
        messageId,
        timestampRaw,
        messageText: body,
        contentKind: "text",
        mediaId: null,
        mimeType: "",
        fileName: "",
      };
    }

    if (kind === "image") {
      const img = message?.image || {};
      const cap = String(img.caption || "").trim();
      return {
        messageId,
        timestampRaw,
        messageText: cap || "[Image]",
        contentKind: "image",
        mediaId: img.id || null,
        mimeType: img.mime_type || "",
        fileName: "",
      };
    }

    if (kind === "video") {
      const v = message?.video || {};
      const cap = String(v.caption || "").trim();
      return {
        messageId,
        timestampRaw,
        messageText: cap || "[Video]",
        contentKind: "video",
        mediaId: v.id || null,
        mimeType: v.mime_type || "",
        fileName: "",
      };
    }

    if (kind === "document") {
      const d = message?.document || {};
      const fn = d.filename ? String(d.filename) : "file";
      const cap = String(d.caption || "").trim();
      return {
        messageId,
        timestampRaw,
        messageText: cap || fn,
        contentKind: "document",
        mediaId: d.id || null,
        mimeType: d.mime_type || "",
        fileName: fn,
      };
    }

    if (kind === "audio") {
      const a = message?.audio || {};
      return {
        messageId,
        timestampRaw,
        messageText: "[Audio]",
        contentKind: "audio",
        mediaId: a.id || null,
        mimeType: a.mime_type || "",
        fileName: "",
      };
    }

    if (kind === "sticker") {
      const s = message?.sticker || {};
      return {
        messageId,
        timestampRaw,
        messageText: "[Sticker]",
        contentKind: "sticker",
        mediaId: s.id || null,
        mimeType: s.mime_type || "",
        fileName: "",
      };
    }

    return {
      messageId,
      timestampRaw,
      messageText: `[${kind}]`,
      contentKind: "unknown",
      mediaId: null,
      mimeType: "",
      fileName: "",
    };
  }

  async _assertUserOwnsInboundMedia(userId, mediaId) {
    if (!mediaId || !String(mediaId).trim()) {
      throw new Error("Media not found");
    }
    if (!userId || !this._mongoReady()) {
      throw new Error("Media not found");
    }
    const uid = this._toObjectId(userId);
    if (!uid) {
      throw new Error("Media not found");
    }
    const mid = String(mediaId).trim();
    const { wabaId, phoneNumberId } = await this._getConnectionWabaAndPhoneForUser(userId);
    const scope = this._buildConversationListFilter(uid, wabaId, phoneNumberId);
    const doc = await WhatsappMarketingConversation.findOne({
      $and: [scope, { messages: { $elemMatch: { mediaId: mid } } }],
    })
      .select("_id")
      .lean();
    if (!doc) {
      throw new Error("Media not found");
    }
  }

  /**
   * Proxy download from Meta so the dashboard can show images/video/files with JWT auth.
   */
  async pipeInboundMediaToResponse(userId, mediaId, res) {
    await this._assertUserOwnsInboundMedia(userId, mediaId);
    const { accessToken } = await this._resolveWaCredentials(String(userId), {});
    if (!accessToken || !String(accessToken).trim()) {
      throw new Error("WhatsApp not connected");
    }
    const token = String(accessToken).trim();
    const metaResp = await axios.get(`${this.baseURL}/${encodeURIComponent(String(mediaId).trim())}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const downloadUrl = metaResp.data?.url;
    const mimeType = metaResp.data?.mime_type || "application/octet-stream";
    if (!downloadUrl) {
      throw new Error("Media URL not available from Meta");
    }
    const binResp = await axios.get(String(downloadUrl), {
      headers: { Authorization: `Bearer ${token}` },
      responseType: "stream",
      validateStatus: () => true,
    });
    if (binResp.status >= 400) {
      throw new Error(`Media download failed (${binResp.status})`);
    }
    res.setHeader("Content-Type", mimeType);
    res.setHeader("Cache-Control", "private, max-age=300");
    binResp.data.on("error", () => {
      if (!res.headersSent) {
        res.status(502).end();
      }
    });
    binResp.data.pipe(res);
  }

  async _persistInboundToDb({
    userId,
    from,
    normalizedFrom,
    phoneNumberId,
    businessAccountId,
    messageText,
    messageId,
    messageTimestamp,
    lookupContacts,
    contentKind = "text",
    mediaId = null,
    mimeType = "",
    fileName = "",
  }) {
    const contact = lookupContacts.find((c) => {
      const normalizedContactPhone = String(c.phone || "").replace(/[\s+]/g, "");
      return (
        normalizedContactPhone === normalizedFrom ||
        normalizedContactPhone.endsWith(normalizedFrom) ||
        normalizedFrom.endsWith(normalizedContactPhone)
      );
    });

    const inbound = {
      id: messageId,
      from,
      text: messageText,
      timestamp: messageTimestamp,
      type: "received",
      contentKind: contentKind || "text",
      mediaId: mediaId && String(mediaId).trim() ? String(mediaId).trim() : null,
      mimeType: mimeType ? String(mimeType) : "",
      fileName: fileName ? String(fileName) : "",
    };

    const wabaNorm = businessAccountId ? String(businessAccountId).trim() : "";

    let doc = null;
    if (wabaNorm) {
      doc = await WhatsappMarketingConversation.findOne({
        userId,
        phoneNormalized: normalizedFrom,
        businessAccountId: wabaNorm,
      });
    }
    if (!doc && wabaNorm && phoneNumberId) {
      doc = await WhatsappMarketingConversation.findOne({
        userId,
        phoneNormalized: normalizedFrom,
        $or: [{ businessAccountId: null }, { businessAccountId: "" }],
        phoneNumberId,
      });
      if (doc) {
        doc.businessAccountId = wabaNorm;
      }
    }
    if (!doc && !wabaNorm) {
      doc = await WhatsappMarketingConversation.findOne({
        userId,
        phoneNormalized: normalizedFrom,
        $or: [{ businessAccountId: null }, { businessAccountId: "" }],
      });
    }

    if (!doc) {
      const created = await WhatsappMarketingConversation.create({
        userId,
        publicId: uuidv4(),
        phone: from,
        phoneNormalized: normalizedFrom,
        phoneNumberId: phoneNumberId || null,
        businessAccountId: wabaNorm || null,
        name: contact?.name || `+${from}`,
        lastMessage: messageText,
        lastMessageAt: new Date(messageTimestamp),
        unread: true,
        unreadCount: 1,
        messages: [inbound],
      });
      this._emitWhatsappInboxEvent(userId, {
        type: "message_received",
        conversationId: created.publicId,
      });
      return;
    }

    if (phoneNumberId) doc.phoneNumberId = phoneNumberId;
    if (businessAccountId) doc.businessAccountId = String(businessAccountId);
    doc.lastMessage = messageText;
    doc.lastMessageAt = new Date(messageTimestamp);
    if (contact && (!doc.name || String(doc.name).startsWith("+"))) {
      doc.name = contact.name;
    }
    if (!doc.messages.some((m) => m.id === messageId)) {
      doc.messages.push(inbound);
      doc.unread = true;
      doc.unreadCount = Math.max(0, Number(doc.unreadCount) || 0) + 1;
    }
    await doc.save();
    this._emitWhatsappInboxEvent(userId, {
      type: "message_received",
      conversationId: doc.publicId,
    });
  }

  _normGraphId(v) {
    return v != null && String(v).trim() ? String(v).trim() : null;
  }

  /** Active WhatsApp line from saved connection (scopes inbox to this WABA + number). */
  async _getConnectionWabaAndPhoneForUser(userId) {
    const uid = this._toObjectId(userId);
    if (!uid || !this._mongoReady()) {
      return { wabaId: null, phoneNumberId: null };
    }
    try {
      const conn = await WhatsappMarketingConnection.findOne({ userId: uid })
        .select("businessAccountId phoneNumberId")
        .lean();
      return {
        wabaId: this._normGraphId(conn?.businessAccountId),
        phoneNumberId:
          conn?.phoneNumberId != null && String(conn.phoneNumberId).trim()
            ? String(conn.phoneNumberId).trim()
            : null,
      };
    } catch (e) {
      console.error("WhatsApp _getConnectionWabaAndPhoneForUser:", e);
      return { wabaId: null, phoneNumberId: null };
    }
  }

  /**
   * Contacts are scoped per WhatsApp Business Account (same saved connection as inbox).
   * Legacy rows with no businessAccountId are migrated to the current WABA when one exists.
   */
  async _ensureContactsWabaScope(userId) {
    const uid = this._toObjectId(userId);
    if (!uid || !this._mongoReady()) {
      return { uid: null, wabaId: null, listQuery: null, dupQueryBase: null };
    }
    const { wabaId } = await this._getConnectionWabaAndPhoneForUser(userId);
    if (wabaId) {
      try {
        await WhatsappMarketingContact.updateMany(
          {
            userId: uid,
            $or: [{ businessAccountId: null }, { businessAccountId: "" }],
          },
          { $set: { businessAccountId: wabaId } }
        );
      } catch (e) {
        console.error("WhatsApp contact WABA migration:", e);
      }
      const base = { userId: uid, businessAccountId: wabaId };
      return { uid, wabaId, listQuery: base, dupQueryBase: base };
    }
    const legacy = {
      userId: uid,
      $or: [{ businessAccountId: null }, { businessAccountId: "" }],
    };
    return { uid, wabaId: null, listQuery: legacy, dupQueryBase: legacy };
  }

  _conversationBelongsToActiveScope(doc, wabaId, phoneNumberId) {
    if (!doc) return false;
    const dWaba = this._normGraphId(doc.businessAccountId);
    if (wabaId && dWaba === wabaId) return true;
    if ((!dWaba || dWaba === "") && phoneNumberId && doc.phoneNumberId) {
      return String(doc.phoneNumberId).trim() === String(phoneNumberId).trim();
    }
    return false;
  }

  /**
   * List filter: conversations for the currently saved WABA, or legacy rows (no WABA) tied to this phone_number_id.
   */
  _buildConversationListFilter(uid, wabaId, phoneNumberId) {
    const f = { userId: uid };
    const or = [];
    if (wabaId) {
      or.push({ businessAccountId: wabaId });
    }
    if (phoneNumberId) {
      or.push({
        $and: [
          { $or: [{ businessAccountId: null }, { businessAccountId: "" }] },
          { phoneNumberId: String(phoneNumberId).trim() },
        ],
      });
    }
    if (or.length === 0) {
      return f;
    }
    return { ...f, $or: or };
  }

  async _findConversationForUserScope(userId, publicId) {
    const uid = this._toObjectId(userId);
    if (!uid || !this._mongoReady()) return null;
    const { wabaId, phoneNumberId } = await this._getConnectionWabaAndPhoneForUser(userId);
    const doc = await WhatsappMarketingConversation.findOne({
      userId: uid,
      publicId,
    });
    if (!doc) return null;
    if (!this._conversationBelongsToActiveScope(doc, wabaId, phoneNumberId)) {
      return null;
    }
    return doc;
  }

  /**
   * Resolve phone number id, access token, and WABA id for API calls.
   * accessToken: Mongo wins over headers when user has a connection.
   * businessAccountId priority: conversation (webhook thread) > Mongo > client headers/localStorage.
   *   Headers often carry a Meta *Business* id or stale value — must not override DB WABA.
   * phoneNumberId: explicit non-empty override wins, else Mongo, else header.
   */
  async _resolveWaCredentials(userId, overrides = {}) {
    let {
      phoneNumberId,
      accessToken,
      businessAccountId: businessAccountIdFromClient,
      conversationBusinessAccountId,
    } = overrides;

    let doc = null;
    if (userId && this._mongoReady()) {
      try {
        doc = await WhatsappMarketingConnection.findOne({ userId });
        if (doc) {
          if (doc.accessToken) {
            accessToken = doc.accessToken;
          }
          if (!phoneNumberId && doc.phoneNumberId) {
            phoneNumberId = doc.phoneNumberId;
          }
        }
      } catch (e) {
        console.error("WhatsApp _resolveWaCredentials DB error:", e);
      }
    }

    const businessAccountId =
      this._normGraphId(conversationBusinessAccountId) ||
      this._normGraphId(doc?.businessAccountId) ||
      this._normGraphId(businessAccountIdFromClient) ||
      this._normGraphId(this.connection.businessAccountId);

    if (!accessToken) accessToken = this.connection.accessToken;
    if (!phoneNumberId) phoneNumberId = this.connection.phoneNumberId;

    return { phoneNumberId, accessToken, businessAccountId };
  }

  /**
   * Exchange Embedded Signup / FB.login code for a user access token (server-side only).
   */
  async exchangeCodeForAccessToken(code) {
    const clientId =
      process.env.WHATSAPP_FB_APP_ID || process.env.FB_APP_ID;
    const clientSecret =
      process.env.WHATSAPP_FB_APP_SECRET || process.env.FB_APP_SECRET;
    if (!clientId || !clientSecret) {
      throw new Error(
        "WHATSAPP_FB_APP_ID / WHATSAPP_FB_APP_SECRET (or FB_APP_ID / FB_APP_SECRET) must be set"
      );
    }
    const params = {
      client_id: clientId,
      client_secret: clientSecret,
      code: String(code).trim(),
    };
    const redirectUri = process.env.WHATSAPP_OAUTH_REDIRECT_URI;
    if (redirectUri) {
      params.redirect_uri = redirectUri;
    }
    const url = "https://graph.facebook.com/v19.0/oauth/access_token";
    const res = await axios.get(url, { params });
    const accessToken = res.data?.access_token;
    if (!accessToken) {
      throw new Error("No access_token in Facebook token response");
    }
    return accessToken;
  }

  /**
   * Full flow: code from FB.login + IDs from WA_EMBEDDED_SIGNUP FINISH → save DB + verify phone.
   */
  async connectFromEmbeddedSignup(userId, { code, phoneNumberId, wabaId, businessId }) {
    if (!code || !phoneNumberId) {
      throw new Error("code and phoneNumberId are required");
    }
    const accessToken = await this.exchangeCodeForAccessToken(code);
    return this.connect(userId, phoneNumberId, accessToken, wabaId || null, null, {
      metaBusinessId: businessId || null,
    });
  }

  async connect(
    userId,
    phoneNumberId,
    accessToken,
    businessAccountId = null,
    webhookVerifyToken = null,
    options = {}
  ) {
    try {
      const { metaBusinessId = null } = options || {};
      const url = `${this.baseURL}/${phoneNumberId}`;
      const response = await axios.get(url, {
        params: {
          access_token: accessToken,
          fields: "id,display_phone_number,verified_name",
        },
      });

      const wabaId = businessAccountId || null;
      const verifyToken =
        webhookVerifyToken || crypto.randomBytes(16).toString("hex");

      const payload = {
        connected: true,
        phoneNumberId,
        accessToken,
        businessAccountId: wabaId,
        metaBusinessId: metaBusinessId || null,
        webhookVerifyToken: verifyToken,
        phoneNumber: response.data.display_phone_number,
        verifiedName: response.data.verified_name,
      };

      if (userId && this._mongoReady()) {
        await WhatsappMarketingConnection.findOneAndUpdate(
          { userId },
          { userId, ...payload },
          { upsert: true, new: true, setDefaultsOnInsert: true }
        );
      } else {
        this.connection = { ...payload };
      }

      const provisioning = await this._postConnectWabaProvisioning(
        phoneNumberId,
        accessToken,
        wabaId
      );

      return {
        connected: true,
        phoneNumber: response.data.display_phone_number,
        verifiedName: response.data.verified_name,
        phoneNumberId,
        businessAccountId: wabaId,
        webhookVerifyToken: verifyToken,
        accessToken,
        ...(provisioning.provisioningErrors?.length
          ? { metaProvisioningWarnings: provisioning.provisioningErrors }
          : {}),
      };
    } catch (error) {
      const errorMessage =
        error.response?.data?.error?.message ||
        error.message ||
        "Failed to connect to WhatsApp";
      throw new Error(errorMessage);
    }
  }

  /**
   * After a new WABA / number connection, register the Cloud API number and subscribe this app to the WABA.
   * Uses Graph v19.0. Failures are logged only — connect still succeeds (e.g. already registered).
   * PIN: WHATSAPP_REGISTER_PIN (default 000000).
   */
  async _postConnectWabaProvisioning(phoneNumberId, accessToken, businessAccountId) {
    const graphV19 = "https://graph.facebook.com/v19.0";
    const pid = phoneNumberId != null ? String(phoneNumberId).trim() : "";
    const token = accessToken != null ? String(accessToken).trim() : "";
    const waba = businessAccountId != null ? String(businessAccountId).trim() : "";
    const pin = String(process.env.WHATSAPP_REGISTER_PIN || "000000").trim() || "000000";

    const warnings = [];

    if (!pid || !token) {
      return { provisioningErrors: [{ step: "skip", message: "missing phoneNumberId or token" }] };
    }

    try {
      const regRes = await axios.post(
        `${graphV19}/${encodeURIComponent(pid)}/register`,
        {
          messaging_product: "whatsapp",
          pin,
        },
        {
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          validateStatus: () => true,
        }
      );
      if (regRes.status >= 400) {
        const msg =
          regRes.data?.error?.message || `HTTP ${regRes.status}`;
        warnings.push({ step: "register", message: msg });
        console.warn("[WhatsAppMarketing] POST /register:", msg);
      }
    } catch (e) {
      const msg = this._graphErrorMessage(e);
      warnings.push({ step: "register", message: msg });
      console.warn("[WhatsAppMarketing] POST /register error:", msg);
    }

    if (waba) {
      try {
        const subRes = await axios.post(
          `${graphV19}/${encodeURIComponent(waba)}/subscribed_apps`,
          {},
          {
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
            validateStatus: () => true,
          }
        );
        if (subRes.status >= 400) {
          const msg =
            subRes.data?.error?.message || `HTTP ${subRes.status}`;
          warnings.push({ step: "subscribed_apps", message: msg });
          console.warn("[WhatsAppMarketing] POST /subscribed_apps:", msg);
        }
      } catch (e) {
        const msg = this._graphErrorMessage(e);
        warnings.push({ step: "subscribed_apps", message: msg });
        console.warn("[WhatsAppMarketing] POST /subscribed_apps error:", msg);
      }
    } else {
      console.warn(
        "[WhatsAppMarketing] Skipped subscribed_apps: no businessAccountId (WABA id)"
      );
    }

    return warnings.length ? { provisioningErrors: warnings } : {};
  }

  _graphErrorMessage(err) {
    return (
      err.response?.data?.error?.message ||
      err.message ||
      "Meta API request failed"
    );
  }

  _formatThroughput(throughput) {
    if (throughput == null) return null;
    if (typeof throughput === "object" && throughput.level != null) {
      return String(throughput.level);
    }
    if (typeof throughput === "string") return throughput;
    try {
      return JSON.stringify(throughput);
    } catch {
      return String(throughput);
    }
  }

  async _fetchPhoneNumberFromMeta(phoneNumberId, accessToken) {
    const url = `${this.baseURL}/${phoneNumberId}`;
    const extended =
      "display_phone_number,verified_name,quality_rating,code_verification_status,name_status,platform_type,throughput,account_mode,is_official_business_account,messaging_limit_tier";
    const minimal =
      "display_phone_number,verified_name,quality_rating,code_verification_status,name_status";
    try {
      const { data } = await axios.get(url, {
        params: { access_token: accessToken, fields: extended },
      });
      return data;
    } catch (firstErr) {
      try {
        const { data } = await axios.get(url, {
          params: { access_token: accessToken, fields: minimal },
        });
        return data;
      } catch {
        throw firstErr;
      }
    }
  }

  async _fetchWabaFromMeta(wabaId, accessToken) {
    const url = `${this.baseURL}/${wabaId}`;
    const extended =
      "name,timezone_id,currency,message_template_namespace,business_verification_status,country";
    const minimal = "name,timezone_id,currency,message_template_namespace";
    try {
      const { data } = await axios.get(url, {
        params: { access_token: accessToken, fields: extended },
      });
      return data;
    } catch (firstErr) {
      try {
        const { data } = await axios.get(url, {
          params: { access_token: accessToken, fields: minimal },
        });
        return data;
      } catch {
        throw firstErr;
      }
    }
  }

  /**
   * Phone number IDs authorized for this token under the WABA (Cloud API send target).
   * Used when stored phoneNumberId is stale or from another app (Graph #100 / subcode 33).
   */
  async _fetchWabaPhoneNumberIds(wabaId, accessToken) {
    if (!wabaId || !accessToken) return [];
    const ids = [];
    let url = `${this.baseURL}/${wabaId}/phone_numbers`;
    let config = { params: { access_token: accessToken } };
    try {
      for (let page = 0; page < 25 && url; page++) {
        const { data } = await axios.get(url, config);
        const rows = Array.isArray(data?.data) ? data.data : [];
        for (const r of rows) {
          const id = r?.id != null ? String(r.id).trim() : "";
          if (id && !ids.includes(id)) ids.push(id);
        }
        const next = data?.paging?.next;
        url = typeof next === "string" && next.trim() ? next.trim() : null;
        config = {};
      }
      return ids;
    } catch (e) {
      console.warn(
        "WhatsApp _fetchWabaPhoneNumberIds:",
        e.response?.data || e.message
      );
      return ids.length ? ids : [];
    }
  }

  /**
   * Resolve WABA id from a Cloud API phone number id (when connection has no businessAccountId).
   */
  async _discoverWabaIdFromPhoneNumber(phoneNumberId, accessToken) {
    if (!phoneNumberId || !accessToken) return null;
    const pid = String(phoneNumberId).trim();
    if (!pid) return null;
    const fieldSets = [
      "whatsapp_business_account{id}",
      "whatsapp_business_account",
      "id,whatsapp_business_account",
    ];
    for (const fields of fieldSets) {
      try {
        const { data } = await axios.get(`${this.baseURL}/${pid}`, {
          params: { access_token: accessToken, fields },
        });
        const w = data?.whatsapp_business_account;
        const id =
          w && typeof w === "object" && w.id != null
            ? String(w.id).trim()
            : typeof w === "string"
              ? w.trim()
              : "";
        if (id) return id;
      } catch {
        /* try next field set */
      }
    }
    return null;
  }

  /**
   * If `id` is a Meta Business portfolio id, lists owned WhatsApp Business Account ids.
   */
  async _fetchOwnedWabaIds(graphBusinessOrUnknownId, accessToken) {
    if (!graphBusinessOrUnknownId || !accessToken) return [];
    const id = String(graphBusinessOrUnknownId).trim();
    if (!id) return [];
    try {
      const url = `${this.baseURL}/${id}/owned_whatsapp_business_accounts`;
      const { data } = await axios.get(url, {
        params: { access_token: accessToken },
      });
      const rows = Array.isArray(data?.data) ? data.data : [];
      return rows.map((r) => r?.id).filter(Boolean).map(String);
    } catch {
      return [];
    }
  }

  /** Alternate WABA ids when GET/POST on primary id returns Graph #100/#33 (wrong id type or stale). */
  async _wabaIdFallbackAfterGraphFailure(primaryWaba, phoneNumberId, accessToken) {
    const out = [];
    const push = (w) => {
      const s = this._normGraphId(w);
      if (s && !out.includes(s)) out.push(s);
    };
    const primary = this._normGraphId(primaryWaba);
    if (phoneNumberId) {
      const d = await this._discoverWabaIdFromPhoneNumber(phoneNumberId, accessToken);
      if (d && d !== primary) push(d);
    }
    const owned = await this._fetchOwnedWabaIds(primary, accessToken);
    for (const o of owned) {
      if (o !== primary) push(o);
    }
    return out;
  }

  async _persistPreferredPhoneNumberId(userId, phoneNumberId) {
    if (!userId || !this._mongoReady() || !phoneNumberId) return;
    try {
      const uid = this._toObjectId(userId);
      if (!uid) return;
      const pid = String(phoneNumberId).trim();
      if (!pid) return;
      await WhatsappMarketingConnection.updateOne(
        { userId: uid },
        { $set: { phoneNumberId: pid } }
      );
    } catch (e) {
      console.error("WhatsApp _persistPreferredPhoneNumberId:", e);
    }
  }

  async _persistPreferredBusinessAccountId(userId, wabaId) {
    if (!userId || !this._mongoReady() || !wabaId) return;
    try {
      const uid = this._toObjectId(userId);
      if (!uid) return;
      const wid = String(wabaId).trim();
      if (!wid) return;
      await WhatsappMarketingConnection.updateOne(
        { userId: uid },
        { $set: { businessAccountId: wid } }
      );
    } catch (e) {
      console.error("WhatsApp _persistPreferredBusinessAccountId:", e);
    }
  }

  _isGraphPhoneIdRejectedForPost(err) {
    const status = err.response?.status;
    /** Wrong / stale Graph phone_number_id often returns 404 or 400/#100 — retry other IDs from WABA. */
    if (status === 404) return true;
    const fb = err.response?.data?.error;
    const msg = fb?.message ? String(fb.message).toLowerCase() : "";
    return (
      status === 400 &&
      fb?.code === 100 &&
      (fb?.error_subcode === 33 || msg.includes("does not exist"))
    );
  }

  /** User-facing detail from axios / Meta Graph errors. */
  _formatWhatsappGraphError(err) {
    try {
      const fb = err?.response?.data?.error;
      if (fb && typeof fb === "object") {
        const parts = [fb.message || err.message];
        if (fb.code != null) parts.push(`Meta ${fb.code}`);
        if (fb.error_subcode != null) parts.push(`sub ${fb.error_subcode}`);
        return parts.filter(Boolean).join(" — ");
      }
      const st = err?.response?.status;
      if (st) return `${err.message || "Request failed"} (HTTP ${st})`;
    } catch {
      /* fall through */
    }
    return err?.message || String(err);
  }

  /**
   * Try postOnce(phoneNumberId) over candidate ids, then ids from WABA /phone_numbers.
   */
  async _executeWithWhatsappPhoneIdFallback({
    postOnce,
    candidateIds,
    token,
    wabaId,
    userId,
    initialResolvedPhoneId,
  }) {
    const tried = new Set();
    let lastErr = null;
    const initial = initialResolvedPhoneId
      ? String(initialResolvedPhoneId).trim()
      : "";

    const tryPid = async (pid) => {
      const s = pid != null ? String(pid).trim() : "";
      if (!s || tried.has(s)) return undefined;
      tried.add(s);
      try {
        const result = await postOnce(s);
        if (userId && initial && s !== initial) {
          await this._persistPreferredPhoneNumberId(userId, s);
        }
        return result;
      } catch (err) {
        lastErr = err;
        if (!this._isGraphPhoneIdRejectedForPost(err)) throw err;
        return undefined;
      }
    };

    for (const pid of candidateIds || []) {
      const r = await tryPid(pid);
      if (r !== undefined) return r;
    }

    if (lastErr && token) {
      const wabaChain = [];
      const pushWaba = (w) => {
        const s = w != null ? String(w).trim() : "";
        if (s && !wabaChain.includes(s)) wabaChain.push(s);
      };
      pushWaba(wabaId);
      const probePhone =
        (initial && String(initial).trim()) ||
        (candidateIds || []).map((x) => String(x).trim()).find(Boolean);
      const discovered = await this._discoverWabaIdFromPhoneNumber(probePhone, token);
      pushWaba(discovered);
      if (discovered && userId) {
        await this._persistPreferredBusinessAccountId(userId, discovered);
      }

      for (const w of wabaChain) {
        const fromWaba = await this._fetchWabaPhoneNumberIds(w, token);
        for (const pid of fromWaba) {
          const r = await tryPid(pid);
          if (r !== undefined) return r;
        }
      }
    }

    if (lastErr) throw lastErr;
    throw new Error("WhatsApp send failed: no phone number id to try");
  }

  _wabaBusinessVerificationIsMissing(v) {
    return v == null || String(v).trim() === "";
  }

  /**
   * Graph sometimes omits `business_verification_status` on combined WABA field sets, or the
   * token only succeeds on a minimal WABA query (which drops this field). Try a dedicated
   * WABA read, then Meta Business portfolio `verification_status` using stored metaBusinessId.
   */
  async _enrichWabaRawBusinessVerification(wabaRaw, doc) {
    if (!wabaRaw || !doc?.accessToken) return;
    if (!this._wabaBusinessVerificationIsMissing(wabaRaw.business_verification_status))
      return;

    const token = doc.accessToken;

    if (doc.businessAccountId) {
      try {
        const { data } = await axios.get(
          `${this.baseURL}/${doc.businessAccountId}`,
          {
            params: {
              access_token: token,
              fields: "business_verification_status",
            },
          }
        );
        if (!this._wabaBusinessVerificationIsMissing(data?.business_verification_status)) {
          wabaRaw.business_verification_status = data.business_verification_status;
          return;
        }
      } catch {
        /* ignore */
      }
    }

    if (doc.metaBusinessId) {
      try {
        const { data } = await axios.get(`${this.baseURL}/${doc.metaBusinessId}`, {
          params: {
            access_token: token,
            fields: "verification_status",
          },
        });
        if (!this._wabaBusinessVerificationIsMissing(data?.verification_status)) {
          wabaRaw.business_verification_status = data.verification_status;
        }
      } catch {
        /* ignore */
      }
    }
  }

  /**
   * Best-effort messaging cost rows from Meta (not the same as remaining prepaid wallet balance).
   */
  async _fetchWabaPricingAnalyticsMonthly(wabaId, accessToken) {
    const end = Math.floor(Date.now() / 1000);
    const start = end - 62 * 24 * 60 * 60;
    const url = `${this.baseURL}/${wabaId}/pricing_analytics`;
    try {
      const { data } = await axios.get(url, {
        params: {
          access_token: accessToken,
          start,
          end,
          granularity: "MONTHLY",
        },
      });
      return { ok: true, data };
    } catch (err) {
      return { ok: false, error: this._graphErrorMessage(err) };
    }
  }

  _summarizePricingAnalyticsSpend(apiPayload) {
    const list = apiPayload?.data;
    if (!Array.isArray(list) || list.length === 0) return null;
    let total = 0;
    let parts = 0;
    let currency = null;
    for (const row of list) {
      if (!row || typeof row !== "object") continue;
      if (typeof row.currency === "string") currency = currency || row.currency;
      for (const k of Object.keys(row)) {
        const v = row[k];
        const kl = k.toLowerCase();
        if (
          typeof v === "number" &&
          !Number.isNaN(v) &&
          (kl.includes("cost") || kl.includes("amount") || kl === "spend")
        ) {
          total += v;
          parts += 1;
        }
      }
    }
    if (parts === 0) return null;
    return { total, currency, dataPoints: list.length };
  }

  _metaBillingLinks() {
    return {
      addPaymentMethod:
        process.env.META_BILLING_PAYMENT_METHODS_URL ||
        "https://business.facebook.com/billing_hub/payment_methods",
      billingHub:
        process.env.META_BILLING_HUB_URL ||
        "https://business.facebook.com/billing_hub/",
      whatsappSettings:
        process.env.META_WHATSAPP_ACCOUNT_SETTINGS_URL ||
        "https://business.facebook.com/latest/settings/whatsapp_account",
    };
  }

  /**
   * WhatsApp connection status from MongoDB, enriched with live Meta Graph fields when possible.
   * GET /whatsapp-marketing/status — access token is never returned.
   */
  async getStatus(userId = null) {
    const emptyMeta = {
      wabaAccountStatus: null,
      phoneNumberStatus: null,
      metaLiveFetchErrors: null,
      wabaBilling: null,
    };
    if (!userId) {
      return {
        connected: false,
        phoneNumberId: null,
        phoneNumber: null,
        verifiedName: null,
        businessAccountId: null,
        webhookVerifyToken: null,
        metaBusinessId: null,
        ...emptyMeta,
      };
    }
    if (!this._mongoReady()) {
      throw new Error(
        "Database is not connected. WhatsApp status is read from the database only."
      );
    }
    const doc = await WhatsappMarketingConnection.findOne({ userId });
    if (!doc) {
      return {
        connected: false,
        phoneNumberId: null,
        phoneNumber: null,
        verifiedName: null,
        businessAccountId: null,
        webhookVerifyToken: null,
        metaBusinessId: null,
        ...emptyMeta,
      };
    }

    const result = {
      connected: !!doc.connected,
      phoneNumberId: doc.phoneNumberId,
      phoneNumber: doc.phoneNumber,
      verifiedName: doc.verifiedName,
      businessAccountId: doc.businessAccountId,
      webhookVerifyToken: doc.webhookVerifyToken,
      metaBusinessId: doc.metaBusinessId || null,
      updatedAt: doc.updatedAt || null,
      wabaAccountStatus: null,
      phoneNumberStatus: null,
      metaLiveFetchErrors: null,
      wabaBilling: null,
    };

    if (!doc.connected || !doc.accessToken) {
      return result;
    }

    const errors = [];
    let phoneRaw = null;
    let wabaRaw = null;

    if (doc.phoneNumberId) {
      try {
        phoneRaw = await this._fetchPhoneNumberFromMeta(
          doc.phoneNumberId,
          doc.accessToken
        );
      } catch (e) {
        errors.push({
          source: "phone_number",
          message: this._graphErrorMessage(e),
        });
      }
    }

    if (doc.businessAccountId) {
      try {
        wabaRaw = await this._fetchWabaFromMeta(
          doc.businessAccountId,
          doc.accessToken
        );
        await this._enrichWabaRawBusinessVerification(wabaRaw, doc);
      } catch (e) {
        errors.push({
          source: "waba",
          message: this._graphErrorMessage(e),
        });
      }
    }

    if (phoneRaw) {
      result.phoneNumberStatus = {
        displayPhoneNumber: phoneRaw.display_phone_number ?? null,
        verifiedName: phoneRaw.verified_name ?? null,
        qualityRating: phoneRaw.quality_rating ?? null,
        codeVerificationStatus: phoneRaw.code_verification_status ?? null,
        nameStatus: phoneRaw.name_status ?? null,
        platformType: phoneRaw.platform_type ?? null,
        throughputLevel: this._formatThroughput(phoneRaw.throughput),
        accountMode: phoneRaw.account_mode ?? null,
        isOfficialBusinessAccount:
          phoneRaw.is_official_business_account ?? null,
        messagingLimitTier: phoneRaw.messaging_limit_tier ?? null,
      };
      if (phoneRaw.display_phone_number) {
        result.phoneNumber = phoneRaw.display_phone_number;
      }
      if (phoneRaw.verified_name) {
        result.verifiedName = phoneRaw.verified_name;
      }
    }

    if (wabaRaw) {
      result.wabaAccountStatus = {
        name: wabaRaw.name ?? null,
        timezoneId: wabaRaw.timezone_id ?? null,
        currency: wabaRaw.currency ?? null,
        messageTemplateNamespace: wabaRaw.message_template_namespace ?? null,
        businessVerificationStatus:
          wabaRaw.business_verification_status ?? null,
        country: wabaRaw.country ?? null,
      };
    }

    result.wabaBilling = {
      currency: wabaRaw?.currency ?? null,
      /** Meta does not expose remaining prepaid wallet balance on WABA for typical Cloud API tokens. */
      prepaidWalletBalance: null,
      prepaidWalletBalanceNote:
        "Remaining prepaid balance and payment methods are managed in Meta Billing. Open the links below to view your balance, invoices, and add a card or funds.",
      messagingSpend: null,
      messagingSpendError: null,
      metaLinks: this._metaBillingLinks(),
    };

    if (doc.businessAccountId && doc.accessToken) {
      const pa = await this._fetchWabaPricingAnalyticsMonthly(
        doc.businessAccountId,
        doc.accessToken
      );
      if (pa.ok) {
        const spend = this._summarizePricingAnalyticsSpend(pa.data);
        if (spend) result.wabaBilling.messagingSpend = spend;
      } else {
        result.wabaBilling.messagingSpendError = pa.error;
      }
    }

    if (errors.length) {
      result.metaLiveFetchErrors = errors;
    }
    return result;
  }

  async getTemplates(
    phoneNumberId = null,
    accessToken = null,
    businessAccountId = null,
    userId = null
  ) {
    const creds = await this._resolveWaCredentials(userId, {
      phoneNumberId,
      accessToken,
      businessAccountId,
    });
    const token = creds.accessToken;
    let wabaId = creds.businessAccountId;
    const phoneForDiscover = creds.phoneNumberId;

    if (!token) {
      throw new Error(
        "WhatsApp Access Token is required. Please connect first or provide credentials."
      );
    }
    if (!wabaId) {
      throw new Error(
        "WhatsApp Business Account ID is required to fetch templates. Provide it during connection (Meta App Dashboard → WhatsApp → API Setup)."
      );
    }

    const templatesUrl = (waba) => `${this.baseURL}/${waba}/message_templates`;
    let response;
    try {
      response = await axios.get(templatesUrl(wabaId), {
        params: { access_token: token },
      });
    } catch (err) {
      if (!this._isGraphPhoneIdRejectedForPost(err)) throw err;
      const alts = await this._wabaIdFallbackAfterGraphFailure(
        wabaId,
        phoneForDiscover,
        token
      );
      let last = err;
      for (const w of alts) {
        try {
          response = await axios.get(templatesUrl(w), {
            params: { access_token: token },
          });
          if (userId) await this._persistPreferredBusinessAccountId(userId, w);
          break;
        } catch (e2) {
          last = e2;
        }
      }
      if (!response) throw last;
    }

    return (response.data.data || []).map((template) => ({
      id: template.id,
      name: template.name,
      category: template.category,
      status: template.status,
      language: template.language,
      createdAt: template.created_time || new Date().toISOString(),
      components: template.components || [],
    }));
  }

  async createTemplate(
    templateData,
    phoneNumberId = null,
    accessToken = null,
    businessAccountId = null,
    userId = null
  ) {
    const creds = await this._resolveWaCredentials(userId, {
      phoneNumberId,
      accessToken,
      businessAccountId,
    });
    const token = creds.accessToken;
    let wabaId = creds.businessAccountId;
    const phoneForDiscover = creds.phoneNumberId;
    void phoneNumberId;

    if (!token) {
      throw new Error(
        "WhatsApp Access Token is required. Please connect first or provide credentials."
      );
    }
    if (!wabaId) {
      throw new Error("WhatsApp Business Account ID is required to create templates.");
    }

    const {
      name,
      category,
      language,
      header,
      body,
      footer,
      buttons,
      parameterFormat = "named",
      namedParams,
      bodyExample,
    } = templateData;

    if (!name || !category || !language || !body) {
      throw new Error("Template name, category, language, and body are required.");
    }

    // Meta policy: variables cannot be the first or last element in a template body.
    const trimmedBody = String(body).trim();
    if (/^\{\{[^}]+\}\}/.test(trimmedBody)) {
      throw new Error(
        "Template body cannot start with a variable (e.g. {{name}}). " +
        "Add a greeting or static text before the first placeholder. " +
        "Example: \"Hi {{name}}, ...\" instead of \"{{name}}, ...\""
      );
    }
    if (/\{\{[^}]+\}\}$/.test(trimmedBody)) {
      throw new Error(
        "Template body cannot end with a variable (e.g. {{code}}). " +
        "Add static text after the last placeholder. " +
        "Example: \"... use code {{code}} to redeem.\" instead of \"... use code {{code}}\""
      );
    }

    const components = [];

    if (header && header.type && header.text && header.text.trim()) {
      const headerComponent = {
        type: "header",
        format: String(header.type).toLowerCase(),
        text: String(header.text).trim(),
      };

      if (String(header.type).toUpperCase() === "TEXT") {
        headerComponent.example = {
          header_text: [String(header.example || header.text).trim()],
        };
      }
      components.push(headerComponent);
    }

    const bodyComponent = { type: "body", text: String(body).trim() };

    if (parameterFormat === "named") {
      // ── NAMED format ──────────────────────────────────────────────────────────
      // Meta requires {{param_name}} to stay in body text as-is (do NOT convert to {{1}}).
      // Example uses body_text_named_params with matching param_name keys.
      const expectedParams = [];
      const paramRe = /\{\{([^}]+)\}\}/g;
      let m;
      while ((m = paramRe.exec(bodyComponent.text)) !== null) {
        const cleanName = m[1].trim();
        if (!/^\d+$/.test(cleanName)) {
          // only collect actual named params, skip any numeric ones
          expectedParams.push(cleanName);
        }
      }

      // Only attach example when body actually has variables
      if (expectedParams.length > 0) {
        const userParamMap = {};
        if (Array.isArray(namedParams)) {
          namedParams.forEach((p) => {
            const kl = String(p.name).replace(/\{\{|\}\}/g, "").trim();
            if (kl && p.example) userParamMap[kl] = String(p.example).trim();
          });
        }

        const cleanedParams = expectedParams.map((paramName) => ({
          param_name: paramName,
          example: userParamMap[paramName] || paramName, // fallback to param name itself
        }));

        bodyComponent.example = { body_text_named_params: cleanedParams };
      }

    } else {
      // ── POSITIONAL / numbered format ──────────────────────────────────────────
      // Convert {{param_name}} → {{1}}, {{2}} etc. for Meta's positional format.
      let posCounter = 1;
      bodyComponent.text = bodyComponent.text.replace(/\{\{([^}]+)\}\}/g, (match, inner) => {
        const cleanName = inner.trim();
        if (/^\d+$/.test(cleanName)) return match; // already numbered
        return `{{${posCounter++}}}`;
      });

      // Only include example when bodyExample values are provided
      const values = String(bodyExample || "")
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean);
      if (values.length > 0) {
        bodyComponent.example = { body_text: [values] };
      }
    }

    components.push(bodyComponent);

    if (footer && String(footer).trim()) {
      components.push({ type: "footer", text: String(footer).trim() });
    }

    if (Array.isArray(buttons) && buttons.length > 0) {
      const buttonComponents = buttons
        .filter((b) => b && b.text)
        .map((b) => {
          if (b.type === "QUICK_REPLY") {
            return { type: "quick_reply", text: b.text };
          }
          if (b.type === "URL") {
            const urlBtn = { type: "url", text: b.text, url: b.url };
            if (b.example) urlBtn.example = [b.example];
            return urlBtn;
          }
          if (b.type === "PHONE_NUMBER") {
            return { type: "phone_number", text: b.text, phone_number: b.phoneNumber };
          }
          return null;
        })
        .filter(Boolean);

      if (buttonComponents.length > 0) {
        components.push({ type: "buttons", buttons: buttonComponents });
      }
    }

    // Meta requires exact language codes (case-sensitive). Build a canonical map.
    const LANGUAGE_MAP = {
      en: "en_US", en_us: "en_US", en_gb: "en_GB",
      hi: "hi_IN", hi_in: "hi_IN",
      es: "es_ES", es_es: "es_ES", es_mx: "es_MX", es_ar: "es_AR",
      fr: "fr_FR", fr_fr: "fr_FR", fr_ca: "fr_CA",
      de: "de_DE", de_de: "de_DE",
      pt: "pt_BR", pt_br: "pt_BR", pt_pt: "pt_PT",
      ar: "ar", ar_ae: "ar",
      id: "id", id_id: "id",
      it: "it", it_it: "it",
      ja: "ja", ja_jp: "ja",
      ko: "ko", ko_kr: "ko",
      nl: "nl", nl_nl: "nl",
      pl: "pl", pl_pl: "pl",
      ru: "ru", ru_ru: "ru",
      sv: "sv", sv_se: "sv",
      tr: "tr", tr_tr: "tr",
      zh: "zh_CN", zh_cn: "zh_CN", zh_tw: "zh_TW", zh_hk: "zh_HK",
      ta: "ta", ta_in: "ta",
      te: "te", te_in: "te",
      ml: "ml", ml_in: "ml",
      mr: "mr", mr_in: "mr",
      bn: "bn", bn_in: "bn",
      gu: "gu", gu_in: "gu",
      kn: "kn", kn_in: "kn",
      ur: "ur", ur_pk: "ur",
      pa: "pa", pa_in: "pa",
    };
    const rawLang = String(language || "en_US").trim();
    const formattedLanguage = LANGUAGE_MAP[rawLang.toLowerCase()] || rawLang;

    // Meta requires UPPERCASE for parameter_format: "NAMED" or "POSITIONAL"
    const metaParamFormat = parameterFormat === "named" ? "NAMED" : "POSITIONAL";

    const payload = {
      name,
      category: String(category).toUpperCase(),
      language: formattedLanguage,
      parameter_format: metaParamFormat,
      components,
    };

    const postTemplates = (waba) =>
      axios.post(`${this.baseURL}/${waba}/message_templates`, payload, {
        params: { access_token: token },
        headers: { "Content-Type": "application/json" },
      });

    let response;
    try {
      response = await postTemplates(wabaId);
    } catch (err) {
      if (!this._isGraphPhoneIdRejectedForPost(err)) throw err;
      const alts = await this._wabaIdFallbackAfterGraphFailure(
        wabaId,
        phoneForDiscover,
        token
      );
      let last = err;
      for (const w of alts) {
        try {
          response = await postTemplates(w);
          if (userId) await this._persistPreferredBusinessAccountId(userId, w);
          break;
        } catch (e2) {
          last = e2;
        }
      }
      if (!response) throw last;
    }

    return {
      id: response.data.id,
      name: response.data.name,
      category: response.data.category,
      language: response.data.language,
      status: response.data.status || "PENDING",
      createdAt: new Date().toISOString(),
      components,
    };
  }

  async getContacts(userId) {
    if (!userId) throw new Error("User authentication required");
    this._requireDb();
    const { listQuery } = await this._ensureContactsWabaScope(userId);
    if (!listQuery) {
      return [];
    }
    const docs = await WhatsappMarketingContact.find(listQuery)
      .sort({ updatedAt: -1 })
      .lean();
    return docs.map((d) => this._contactDocToClient(d));
  }

  async createContact(data, userId) {
    if (!userId) throw new Error("User authentication required");
    this._requireDb();
    const { dupQueryBase, wabaId } = await this._ensureContactsWabaScope(userId);
    if (!dupQueryBase) {
      throw new Error("User authentication required");
    }
    const name = String(data.name ?? "").trim();
    const phone = String(data.phone ?? "")
      .replace(/[\s\-()]/g, "")
      .trim();
    if (!name || !phone) {
      throw new Error("Name and phone are required");
    }
    const dup = await WhatsappMarketingContact.findOne({ ...dupQueryBase, phone }).lean();
    if (dup) {
      throw new Error("A contact with this phone number already exists");
    }
    const publicId = uuidv4();
    const tags = data.tags
      ? String(data.tags)
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
      : [];
    const doc = await WhatsappMarketingContact.create({
      userId: dupQueryBase.userId,
      businessAccountId: wabaId || null,
      publicId,
      name,
      phone,
      email: data.email || "",
      status: "Active",
      lastContact: new Date(),
      company: data.company || "",
      tags,
      notes: data.notes || "",
    });
    return this._contactDocToClient(doc);
  }

  /**
   * Import many contacts. Skips rows missing name/phone or duplicate phone (per user + WABA).
   */
  async importContacts(rows, userId) {
    if (!userId) throw new Error("User authentication required");
    this._requireDb();
    const { dupQueryBase } = await this._ensureContactsWabaScope(userId);
    if (!dupQueryBase) {
      return { imported: [], skipped: 0, total: 0 };
    }
    const list = Array.isArray(rows) ? rows : [];
    const imported = [];
    let skipped = 0;
    for (const row of list) {
      const name = String(row.name ?? "").trim();
      const phone = String(row.phone ?? "")
        .replace(/[\s\-()]/g, "")
        .trim();
      if (!name || !phone) {
        skipped += 1;
        continue;
      }
      const exists = await WhatsappMarketingContact.findOne({ ...dupQueryBase, phone }).lean();
      if (exists) {
        skipped += 1;
        continue;
      }
      try {
        const created = await this.createContact(
          {
            name,
            phone,
            email: row.email,
            company: row.company,
            tags: row.tags,
            notes: row.notes,
          },
          userId
        );
        imported.push(created);
      } catch {
        skipped += 1;
      }
    }
    return { imported, skipped, total: imported.length };
  }

  async updateContact(id, data, userId) {
    if (!userId) throw new Error("User authentication required");
    this._requireDb();
    const { listQuery, dupQueryBase } = await this._ensureContactsWabaScope(userId);
    if (!listQuery) throw new Error("User authentication required");
    const doc = await WhatsappMarketingContact.findOne({ ...listQuery, publicId: id });
    if (!doc) throw new Error("Contact not found");
    const next = { ...data };
    if (next.phone != null) {
      next.phone = String(next.phone).replace(/[\s\-()]/g, "").trim();
      const other = await WhatsappMarketingContact.findOne({
        ...dupQueryBase,
        phone: next.phone,
        publicId: { $ne: id },
      }).lean();
      if (other) throw new Error("A contact with this phone number already exists");
    }
    if (next.tags != null) {
      next.tags = String(next.tags)
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
    }
    delete next.publicId;
    delete next.userId;
    delete next.id;
    Object.assign(doc, next);
    await doc.save();
    return this._contactDocToClient(doc);
  }

  async deleteContact(id, userId) {
    if (!userId) throw new Error("User authentication required");
    this._requireDb();
    const { listQuery } = await this._ensureContactsWabaScope(userId);
    if (!listQuery) throw new Error("User authentication required");
    const doc = await WhatsappMarketingContact.findOneAndDelete({ ...listQuery, publicId: id }).lean();
    if (!doc) throw new Error("Contact not found");
    return this._contactDocToClient(doc);
  }

  async getCampaigns(userId) {
    if (!userId) throw new Error("User authentication required");
    this._requireDb();
    const docs = await WhatsappMarketingCampaign.find({ userId })
      .sort({ updatedAt: -1 })
      .lean();
    return docs.map((d) => this._campaignDocToClient(d));
  }

  async createCampaign(data, userId, phoneNumberId = null, accessToken = null) {
    if (!userId) throw new Error("User authentication required");
    this._requireDb();
    const publicId = uuidv4();
    const doc = await WhatsappMarketingCampaign.create({
      userId,
      publicId,
      name: data.name || "Untitled Campaign",
      status: "Active",
      recipients: data.recipients || 0,
      sent: 0,
      opened: 0,
      template: data.template || null,
      contactList: data.contactList || "all",
      description: data.description || "",
      scheduleDate: data.scheduleDate || null,
      scheduleTime: data.scheduleTime || null,
    });

    if (!data.scheduleDate) {
      (async () => {
        try {
          const res = await this.sendBulkMessage(
            {
              contactList: data.contactList || "all",
              message: data.description || "",
              template: data.template || null,
            },
            phoneNumberId,
            accessToken,
            userId
          );
          doc.recipients = res.totalCount || 0;
          doc.sent = res.sentCount || 0;
          doc.failed = res.failedCount || 0;
          
          if (res.failedCount > 0 && Array.isArray(res.results)) {
             doc.errors = res.results.filter(r => r.status === "failed");
          }
          doc.status = "Completed";
          await doc.save();
        } catch (e) {
          console.error("Instant campaign send failed:", e);
          doc.status = "Failed";
          doc.errors = [{ error: e.message }];
          await doc.save();
        }
      })();
    }

    return this._campaignDocToClient(doc);
  }

  replaceVariables(template, contact) {
    let message = String(template || "");
    message = message.replace(/{name}/g, contact.name || "");
    message = message.replace(/{company}/g, contact.company || "");
    message = message.replace(/{email}/g, contact.email || "");
    message = message.replace(/{phone}/g, contact.phone || "");
    return message;
  }

  extractVariables(template, contact) {
    const t = String(template || "");
    const variables = {};
    if (t.includes("{name}")) variables.name = contact.name || "";
    if (t.includes("{company}")) variables.company = contact.company || "";
    if (t.includes("{email}")) variables.email = contact.email || "";
    if (t.includes("{phone}")) variables.phone = contact.phone || "";
    return variables;
  }

  /**
   * True if `inner` should use Meta `parameter_name` (named templates), not positional {{1}}.
   */
  _isTemplateNamedPlaceholderKey(inner) {
    const s = String(inner ?? "").trim();
    if (!s || /^\d+$/.test(s)) return false;
    return /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(s);
  }

  /**
   * Body parameters for Cloud API: **left-to-right** order.
   * Named templates: `{ text, parameter_name }` per Meta (e.g. `utility_order_shipped_01`).
   * Positional `{{1}}`: `{ text }` only.
   * Supports `{{customer_name}}`, `{{order_id}}`, `{{1}}`, legacy `{name}`.
   * @returns {Array<{ text: string, parameter_name?: string }>}
   */
  extractOrderedTemplateBodyParams(message, contact) {
    const text = String(message || "");
    const c = contact && typeof contact === "object" ? contact : {};
    const norm = (v) => (v == null ? "" : String(v).trim());

    const named = (rawKey) => {
      const key = String(rawKey || "")
        .trim()
        .toLowerCase();
      if (/^\d+$/.test(key)) {
        const idx = parseInt(key, 10) - 1;
        const pos = [
          norm(c.name),
          norm(c.company),
          norm(c.email),
          norm(c.phone),
          norm(c.notes),
        ];
        return pos[idx] ?? "";
      }
      switch (key) {
        case "name":
        case "customer_name":
        case "full_name":
        case "client_name":
          return norm(c.name);
        case "company":
        case "collection_name":
        case "business":
          return norm(c.company);
        case "email":
          return norm(c.email);
        case "phone":
        case "mobile":
          return norm(c.phone);
        case "order_id":
        case "orderid":
          return norm(c.order_id ?? c.orderId);
        case "highlight":
        case "offer":
          return norm(c.highlight ?? c.notes ?? c.company);
        default: {
          const direct = c[rawKey] ?? c[key];
          if (direct != null) return norm(direct);
          return "";
        }
      }
    };

    const pushParam = (rawInner, val) => {
      const inner = String(rawInner ?? "").trim();
      let textVal = val;
      if (!textVal && inner) textVal = inner;
      const entry = { text: String(textVal ?? "") };
      if (this._isTemplateNamedPlaceholderKey(inner)) {
        entry.parameter_name = inner;
      }
      return entry;
    };

    const out = [];
    const doubleRe = /\{\{([^}]+)\}\}/g;
    let m;
    while ((m = doubleRe.exec(text)) !== null) {
      const inner = String(m[1] ?? "").trim();
      let val = named(inner);
      if (!val && inner) val = inner;
      out.push(pushParam(inner, val));
    }
    if (out.length === 0) {
      const legacy = /\{(name|company|email|phone)\}/gi;
      while ((m = legacy.exec(text)) !== null) {
        const inner = String(m[1] ?? "").trim();
        let val = named(inner);
        if (!val && inner) val = inner;
        const entry = { text: String(val ?? "") };
        if (inner) entry.parameter_name = inner.toLowerCase();
        out.push(entry);
      }
    }
    return out;
  }

  /**
   * @param {string[]|null} morePhoneNumberIds - Extra Graph phone-number IDs to try if the first POST returns #100/#33 (e.g. conversation vs connection mismatch).
   * @param {string|null} businessAccountIdOverride - WABA from webhook/conversation; wins over stale Mongo for /phone_numbers discovery.
   */
  async sendTextMessage(
    to,
    message,
    phoneNumberId = null,
    accessToken = null,
    userId = null,
    morePhoneNumberIds = null,
    businessAccountIdOverride = null
  ) {
    const overridePhoneId = phoneNumberId;
    const creds = await this._resolveWaCredentials(userId, {
      phoneNumberId,
      accessToken,
      conversationBusinessAccountId: businessAccountIdOverride,
    });
    const phoneId = creds.phoneNumberId;
    const token = creds.accessToken;
    const wabaId = creds.businessAccountId;

    if (!phoneId || !token) {
      throw new Error(
        "WhatsApp Phone Number ID and Access Token are required. Please connect first or provide credentials."
      );
    }

    const phoneNumber = String(to).replace(/[\s+]/g, "");
    const payload = {
      messaging_product: "whatsapp",
      to: phoneNumber,
      type: "text",
      text: { preview_url: false, body: String(message || "") },
    };

    const postOnce = async (pid) => {
      const url = `${this.baseURL}/${pid}/messages`;
      this._logWhatsappSendPayload("sendTextMessage", pid, payload);
      const response = await axios.post(url, payload, {
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
      });
      return response.data;
    };

    const collectFallbackIds = async () => {
      const out = [];
      const push = (v) => {
        const s = v != null && String(v).trim() ? String(v).trim() : "";
        if (s && !out.includes(s)) out.push(s);
      };
      if (userId && this._mongoReady()) {
        try {
          const uid = this._toObjectId(userId);
          if (uid) {
            const conn = await WhatsappMarketingConnection.findOne({ userId: uid })
              .select("phoneNumberId")
              .lean();
            push(conn?.phoneNumberId);
          }
        } catch {
          /* ignore */
        }
      }
      push(overridePhoneId);
      if (Array.isArray(morePhoneNumberIds)) {
        for (const x of morePhoneNumberIds) push(x);
      }
      return out;
    };

    const tryIds = [phoneId, ...(await collectFallbackIds())].filter(Boolean).map(String);
    return await this._executeWithWhatsappPhoneIdFallback({
      postOnce,
      candidateIds: tryIds,
      token,
      wabaId,
      userId,
      initialResolvedPhoneId: phoneId,
    });
  }

  _inferOutboundContentKind(mimeType) {
    const m = String(mimeType || "").toLowerCase();
    if (m.startsWith("image/")) return "image";
    if (m.startsWith("video/")) return "video";
    if (m.startsWith("audio/")) return "audio";
    return "document";
  }

  _defaultSentMediaLabel(contentKind, originalFilename) {
    if (contentKind === "image") return "[Image]";
    if (contentKind === "video") return "[Video]";
    if (contentKind === "audio") return "[Audio]";
    const fn = String(originalFilename || "").trim();
    return fn || "[File]";
  }

  _whatsappOutboundMediaPayload(toPhone, contentKind, mediaGraphId, caption, originalFilename) {
    const to = String(toPhone).replace(/[\s+]/g, "");
    const base = {
      messaging_product: "whatsapp",
      to,
    };
    const cap =
      caption != null && String(caption).trim()
        ? String(caption).trim().slice(0, 1024)
        : undefined;

    if (contentKind === "image") {
      return {
        ...base,
        type: "image",
        image: {
          id: mediaGraphId,
          ...(cap ? { caption: cap } : {}),
        },
      };
    }
    if (contentKind === "video") {
      return {
        ...base,
        type: "video",
        video: {
          id: mediaGraphId,
          ...(cap ? { caption: cap } : {}),
        },
      };
    }
    if (contentKind === "audio") {
      return { ...base, type: "audio", audio: { id: mediaGraphId } };
    }
    const fn =
      String(originalFilename || "file").trim().slice(0, 240) || "file";
    return {
      ...base,
      type: "document",
      document: {
        id: mediaGraphId,
        filename: fn,
        ...(cap ? { caption: cap } : {}),
      },
    };
  }

  async _uploadMediaToMeta(phoneNumberGraphId, token, buffer, mimeType, originalFilename) {
    const form = new FormData();
    form.append("messaging_product", "whatsapp");
    const mt =
      String(mimeType || "application/octet-stream").trim() ||
      "application/octet-stream";
    form.append("type", mt);
    const name =
      String(originalFilename || "upload").replace(/[^\w.\- ]+/g, "_") || "upload";
    form.append("file", buffer, { filename: name });

    const url = `${this.baseURL}/${String(phoneNumberGraphId).trim()}/media`;
    const response = await axios.post(url, form, {
      headers: {
        Authorization: `Bearer ${token}`,
        ...form.getHeaders(),
      },
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
    });
    return response.data;
  }

  /**
   * Upload file to Meta then send as image / video / audio / document (24h session messaging).
   */
  async sendMediaMessage(
    to,
    fileBuffer,
    mimeType,
    originalFilename,
    phoneNumberId = null,
    accessToken = null,
    userId = null,
    morePhoneNumberIds = null,
    businessAccountIdOverride = null,
    caption = ""
  ) {
    if (!fileBuffer || !Buffer.isBuffer(fileBuffer) || fileBuffer.length === 0) {
      throw new Error("File is empty");
    }
    const overridePhoneId = phoneNumberId;
    const creds = await this._resolveWaCredentials(userId, {
      phoneNumberId,
      accessToken,
      conversationBusinessAccountId: businessAccountIdOverride,
    });
    const phoneId = creds.phoneNumberId;
    const token = creds.accessToken;
    const wabaId = creds.businessAccountId;

    if (!phoneId || !token) {
      throw new Error(
        "WhatsApp Phone Number ID and Access Token are required. Please connect first or provide credentials."
      );
    }

    const phoneNumber = String(to).replace(/[\s+]/g, "");
    const contentKind = this._inferOutboundContentKind(mimeType);

    const postOnce = async (pid) => {
      const uploadRes = await this._uploadMediaToMeta(
        pid,
        token,
        fileBuffer,
        mimeType,
        originalFilename
      );
      const mediaGraphId = uploadRes?.id;
      if (!mediaGraphId) {
        throw new Error("WhatsApp media upload did not return a media id");
      }
      const payload = this._whatsappOutboundMediaPayload(
        phoneNumber,
        contentKind,
        String(mediaGraphId),
        caption,
        originalFilename
      );
      const url = `${this.baseURL}/${pid}/messages`;
      this._logWhatsappSendPayload("sendMediaMessage", pid, payload);
      const response = await axios.post(url, payload, {
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
      });
      return Object.assign({}, response.data, {
        _uploadedMediaId: String(mediaGraphId),
      });
    };

    const collectFallbackIds = async () => {
      const out = [];
      const push = (v) => {
        const s = v != null && String(v).trim() ? String(v).trim() : "";
        if (s && !out.includes(s)) out.push(s);
      };
      if (userId && this._mongoReady()) {
        try {
          const uid = this._toObjectId(userId);
          if (uid) {
            const conn = await WhatsappMarketingConnection.findOne({ userId: uid })
              .select("phoneNumberId")
              .lean();
            push(conn?.phoneNumberId);
          }
        } catch {
          /* ignore */
        }
      }
      push(overridePhoneId);
      if (Array.isArray(morePhoneNumberIds)) {
        for (const x of morePhoneNumberIds) push(x);
      }
      return out;
    };

    const tryIds = [phoneId, ...(await collectFallbackIds())].filter(Boolean).map(String);
    return await this._executeWithWhatsappPhoneIdFallback({
      postOnce,
      candidateIds: tryIds,
      token,
      wabaId,
      userId,
      initialResolvedPhoneId: phoneId,
    });
  }

  async sendTemplateMessage(data, phoneNumberId = null, accessToken = null, userId = null) {
    const overridePhoneId = phoneNumberId;
    const creds = await this._resolveWaCredentials(userId, {
      phoneNumberId,
      accessToken,
    });
    const phoneId = creds.phoneNumberId;
    const token = creds.accessToken;
    const wabaId = creds.businessAccountId;

    if (!phoneId || !token) {
      throw new Error(
        "WhatsApp Phone Number ID and Access Token are required. Please connect first or provide credentials."
      );
    }

    const {
      contact,
      templateId,
      templateName,
      language = "en",
      variables = {},
      bodyParameterValues,
    } = data || {};
    const phoneNumber = String(contact || "").replace(/[\s+]/g, "");
    if (!phoneNumber) throw new Error("contact is required");

    const components = [];
    let bodyParams = [];
    if (Array.isArray(bodyParameterValues) && bodyParameterValues.length > 0) {
      bodyParams = bodyParameterValues.map((item, index) => {
        if (item != null && typeof item === "object" && !Array.isArray(item) && "text" in item) {
          const p = { type: "text", text: String(item.text ?? "") };
          p.parameter_name = item.parameter_name ? String(item.parameter_name) : String(index + 1);
          return p;
        }
        return { type: "text", text: String(item ?? ""), parameter_name: String(index + 1) };
      });
    } else if (variables && Object.keys(variables).length > 0) {
      bodyParams = Object.entries(variables).map(([key, value]) => {
        const p = { type: "text", text: String(value ?? "") };
        p.parameter_name = String(key);
        return p;
      });
    }
    let resolvedLanguage = language;
    const needsNaming = bodyParams.some(p => p.parameter_name && /^\d+$/.test(p.parameter_name));
    
    if (wabaId && (templateName || templateId)) {
      try {
        const tName = templateName || templateId;
        const cacheKey = `${wabaId}_${tName}_${language}`;
        this._templateCache = this._templateCache || {};
        
        let metaTemplate = this._templateCache[cacheKey];
        if (!metaTemplate) {
          const templatesUrl = `${this.baseURL}/${wabaId}/message_templates`;
          const response = await axios.get(templatesUrl, { params: { access_token: token, name: tName } });
          const match = response.data?.data?.find(t => t.language === language || t.language?.code === language) || response.data?.data?.[0];
          if (match) {
            metaTemplate = match;
            this._templateCache[cacheKey] = match;
          }
        }
        
        if (metaTemplate) {
          if (metaTemplate.language) {
             resolvedLanguage = typeof metaTemplate.language === "string" ? metaTemplate.language : metaTemplate.language.code || resolvedLanguage;
          }

          if (needsNaming && Array.isArray(metaTemplate.components)) {
            const bodyComp = metaTemplate.components.find(c => String(c.type).toUpperCase() === "BODY");
            if (bodyComp) {
               let expectedNames = [];
               if (bodyComp.example && Array.isArray(bodyComp.example.body_text_named_params)) {
                 expectedNames = bodyComp.example.body_text_named_params.map(p => String(p.param_name));
               } else if (bodyComp.text) {
                 const doubleRe = /\{\{([^}]+)\}\}/g;
                 let m;
                 while ((m = doubleRe.exec(bodyComp.text)) !== null) {
                   expectedNames.push(m[1].trim());
                 }
               }
               
               bodyParams = bodyParams.map((p, i) => {
                 if (p.parameter_name && /^\d+$/.test(p.parameter_name)) {
                    if (expectedNames[i] && !/^\d+$/.test(expectedNames[i])) {
                       return { ...p, parameter_name: expectedNames[i] };
                    }
                 }
                 return p;
               });
            }
          }
        }
      } catch (err) {
        console.error("Template auto-detect error:", err.message);
      }
    }

    if (bodyParams.length > 0) {
      components.push({ type: "body", parameters: bodyParams });
    }

    const payload = {
      messaging_product: "whatsapp",
      to: phoneNumber,
      type: "template",
      template: {
        name: templateName || templateId,
        language: { code: resolvedLanguage },
        ...(components.length > 0 && { components }),
      },
    };

    const postOnce = async (pid) => {
      const url = `${this.baseURL}/${pid}/messages`;
      this._logWhatsappSendPayload("sendTemplateMessage", pid, payload);
      const response = await axios.post(url, payload, {
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
      });
      return response.data;
    };

    const collectFallbackIds = async () => {
      const out = [];
      const push = (v) => {
        const s = v != null && String(v).trim() ? String(v).trim() : "";
        if (s && !out.includes(s)) out.push(s);
      };
      if (userId && this._mongoReady()) {
        try {
          const uid = this._toObjectId(userId);
          if (uid) {
            const conn = await WhatsappMarketingConnection.findOne({ userId: uid })
              .select("phoneNumberId")
              .lean();
            push(conn?.phoneNumberId);
          }
        } catch {
          /* ignore */
        }
      }
      push(overridePhoneId);
      return out;
    };

    const tryIds = [phoneId, ...(await collectFallbackIds())].filter(Boolean).map(String);
    return await this._executeWithWhatsappPhoneIdFallback({
      postOnce,
      candidateIds: tryIds,
      token,
      wabaId,
      userId,
      initialResolvedPhoneId: phoneId,
    });
  }

  async sendBulkMessage(data, phoneNumberId = null, accessToken = null, userId = null) {
    const creds = await this._resolveWaCredentials(userId, {
      phoneNumberId,
      accessToken,
    });
    const phoneId = creds.phoneNumberId;
    const token = creds.accessToken;
    if (!phoneId || !token) {
      throw new Error(
        "WhatsApp Phone Number ID and Access Token are required. Please connect first or provide credentials."
      );
    }

    const { contactList, message, template, contacts, language: templateLanguage } = data || {};

    let targetContacts = [];
    if (contactList === "all" || contactList === "active") {
      if (!userId) {
        throw new Error("User authentication required to send to your contact list");
      }
      const list = await this.getContacts(userId);
      targetContacts = list.filter((c) => c.status === "Active");
    } else if (Array.isArray(contacts)) {
      targetContacts = contacts;
    }

    const results = [];
    let successCount = 0;
    let failureCount = 0;

    for (const contact of targetContacts) {
      try {
        if (template) {
          await this.sendTemplateMessage(
            {
              contact: contact.phone,
              templateId: template,
              language: templateLanguage || "en",
              bodyParameterValues: this.extractOrderedTemplateBodyParams(message, contact),
            },
            phoneId,
            token,
            userId
          );
        } else {
          await this.sendTextMessage(
            contact.phone,
            this.replaceVariables(message, contact),
            phoneId,
            token,
            userId
          );
        }
        successCount++;
        results.push({ contact: contact.phone, status: "success" });
      } catch (err) {
        failureCount++;
        results.push({
          contact: contact.phone,
          status: "failed",
          error: this._formatWhatsappGraphError(err),
        });
      }
    }

    return {
      success: true,
      sentCount: successCount,
      failedCount: failureCount,
      totalCount: targetContacts.length,
      results,
    };
  }

  async _contactLookupList(userId) {
    if (userId && this._mongoReady()) {
      try {
        return await this.getContacts(userId);
      } catch {
        /* fall through */
      }
    }
    return this.contacts;
  }

  async getConversations(userId = null) {
    const contactList = await this._contactLookupList(userId);
    let conversations = [];

    if (userId && this._mongoReady()) {
      try {
        const uid = this._toObjectId(userId);
        if (uid) {
          const { wabaId, phoneNumberId } =
            await this._getConnectionWabaAndPhoneForUser(userId);
          const filter = this._buildConversationListFilter(uid, wabaId, phoneNumberId);
          const docs = await WhatsappMarketingConversation.find(filter)
            .sort({ lastMessageAt: -1 })
            .lean();
          conversations = docs.map((d) => this._conversationDocToClient(d));
        }
      } catch (e) {
        console.error("WhatsApp getConversations DB error:", e);
      }
    }

    if (!userId) {
      conversations = [...this.conversations];
    }

    for (const conv of conversations) {
      const contact = contactList.find((c) => {
        const cPhone = String(c.phone || "").replace(/[\s+]/g, "");
        const convPhone = String(conv.phone || "").replace(/[\s+]/g, "");
        return (
          cPhone === convPhone ||
          convPhone.endsWith(cPhone) ||
          cPhone.endsWith(convPhone)
        );
      });
      if (contact && conv.name && String(conv.name).startsWith("+")) {
        conv.name = contact.name;
      }
    }
    conversations.sort(
      (a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0)
    );
    return conversations;
  }

  async getConversationById(id, userId = null) {
    if (userId && this._mongoReady()) {
      try {
        const uid = this._toObjectId(userId);
        if (uid) {
          const doc = await this._findConversationForUserScope(userId, id);
          if (doc) {
            const hadUnread =
              !!doc.unread || Math.max(0, Number(doc.unreadCount) || 0) > 0;
            doc.unread = false;
            doc.unreadCount = 0;
            await doc.save();
            if (hadUnread) {
              this._emitWhatsappInboxEvent(userId, {
                type: "conversation_read",
                conversationId: doc.publicId,
              });
            }
            const client = this._conversationDocToClient(doc);
            return this._enrichConversationClient(client, userId);
          }
        }
      } catch (e) {
        console.error("WhatsApp getConversationById DB error:", e);
      }
    }

    const conv = this.conversations.find((c) => c.id === id);
    if (!conv) throw new Error("Conversation not found");

    conv.unread = false;
    conv.unreadCount = 0;

    return this._enrichConversationClient(conv, userId);
  }

  async replyToConversation(id, message, phoneNumberId = null, accessToken = null, userId = null) {
    if (userId && this._mongoReady()) {
      const uid = this._toObjectId(userId);
      if (uid) {
        const doc = await this._findConversationForUserScope(userId, id);
        if (doc) {
          const conn = await WhatsappMarketingConnection.findOne({ userId: uid })
            .select("phoneNumberId businessAccountId")
            .lean();
          const outboundPhoneNumberId =
            (conn?.phoneNumberId && String(conn.phoneNumberId).trim()) ||
            (doc.phoneNumberId && String(doc.phoneNumberId).trim()) ||
            phoneNumberId ||
            null;
          const wabaForSend =
            (doc.businessAccountId && String(doc.businessAccountId).trim()) ||
            (conn?.businessAccountId && String(conn.businessAccountId).trim()) ||
            null;
          const result = await this.sendTextMessage(
            doc.phone,
            message,
            outboundPhoneNumberId,
            accessToken,
            String(userId),
            [doc.phoneNumberId, phoneNumberId].filter(
              (x) => x != null && String(x).trim()
            ),
            wabaForSend
          );
          const messageId = result.messages?.[0]?.id || uuidv4();
          const timestamp = new Date().toISOString();

          if (!Array.isArray(doc.messages)) doc.messages = [];
          doc.messages.push({
            id: messageId,
            from: doc.phone,
            text: message,
            timestamp,
            type: "sent",
            contentKind: "text",
          });
          doc.lastMessage = message;
          doc.lastMessageAt = new Date();
          doc.unread = false;
          doc.unreadCount = 0;
          doc.lastSentBy = "business";
          await doc.save();

          this._emitWhatsappInboxEvent(userId, {
            type: "message_sent",
            conversationId: doc.publicId,
            lastMessage: doc.lastMessage,
            timestamp:
              doc.lastMessageAt instanceof Date
                ? doc.lastMessageAt.toISOString()
                : doc.lastMessageAt || new Date().toISOString(),
          });

          return {
            success: true,
            conversation: this._conversationDocToClient(doc),
            messageId,
            reply: { message, timestamp },
          };
        }
      }
    }

    const conv = this.conversations.find((c) => c.id === id);
    if (!conv) throw new Error("Conversation not found");

    const outboundPhoneNumberId = conv.phoneNumberId || phoneNumberId;

    const result = await this.sendTextMessage(
      conv.phone,
      message,
      outboundPhoneNumberId,
      accessToken,
      userId,
      [conv.phoneNumberId, phoneNumberId].filter(
        (x) => x != null && String(x).trim()
      ),
      conv.businessAccountId || null
    );
    const messageId = result.messages?.[0]?.id || uuidv4();
    const timestamp = new Date().toISOString();

    if (!Array.isArray(conv.messages)) conv.messages = [];
    conv.messages.push({
      id: messageId,
      from: conv.phone,
      text: message,
      timestamp,
      type: "sent",
      contentKind: "text",
    });
    conv.lastMessage = message;
    conv.timestamp = timestamp;
    conv.unread = false;
    conv.unreadCount = 0;
    conv.lastSentBy = "business";

    if (userId) {
      this._emitWhatsappInboxEvent(userId, {
        type: "message_sent",
        conversationId: conv.id,
        lastMessage: conv.lastMessage,
        timestamp: conv.timestamp,
      });
    }

    return {
      success: true,
      conversation: conv,
      messageId,
      reply: { message, timestamp },
    };
  }

  async replyToConversationWithMedia(
    id,
    file,
    caption,
    phoneNumberId = null,
    accessToken = null,
    userId = null
  ) {
    const buffer = file?.buffer;
    const mimetype = file?.mimetype;
    const originalname = file?.originalname;
    if (!buffer || !Buffer.isBuffer(buffer)) {
      throw new Error("file is required");
    }

    const cap = caption != null ? String(caption) : "";

    if (userId && this._mongoReady()) {
      const uid = this._toObjectId(userId);
      if (uid) {
        const doc = await this._findConversationForUserScope(userId, id);
        if (doc) {
          const conn = await WhatsappMarketingConnection.findOne({ userId: uid })
            .select("phoneNumberId businessAccountId")
            .lean();
          const outboundPhoneNumberId =
            (conn?.phoneNumberId && String(conn.phoneNumberId).trim()) ||
            (doc.phoneNumberId && String(doc.phoneNumberId).trim()) ||
            phoneNumberId ||
            null;
          const wabaForSend =
            (doc.businessAccountId && String(doc.businessAccountId).trim()) ||
            (conn?.businessAccountId && String(conn.businessAccountId).trim()) ||
            null;

          const result = await this.sendMediaMessage(
            doc.phone,
            buffer,
            mimetype || "application/octet-stream",
            originalname || "file",
            outboundPhoneNumberId,
            accessToken,
            String(userId),
            [doc.phoneNumberId, phoneNumberId].filter(
              (x) => x != null && String(x).trim()
            ),
            wabaForSend,
            cap
          );
          const messageId = result.messages?.[0]?.id || uuidv4();
          const uploadedMediaId = result._uploadedMediaId;
          const timestamp = new Date().toISOString();
          const contentKind = this._inferOutboundContentKind(mimetype);
          const preview =
            cap.trim() || this._defaultSentMediaLabel(contentKind, originalname);

          if (!Array.isArray(doc.messages)) doc.messages = [];
          doc.messages.push({
            id: messageId,
            from: doc.phone,
            text: preview,
            timestamp,
            type: "sent",
            contentKind,
            mediaId: uploadedMediaId,
            mimeType: mimetype || "",
            fileName:
              contentKind === "document"
                ? String(originalname || "").trim()
                : "",
          });
          doc.lastMessage = preview;
          doc.lastMessageAt = new Date();
          doc.unread = false;
          doc.unreadCount = 0;
          doc.lastSentBy = "business";
          await doc.save();

          this._emitWhatsappInboxEvent(userId, {
            type: "message_sent",
            conversationId: doc.publicId,
            lastMessage: doc.lastMessage,
            timestamp:
              doc.lastMessageAt instanceof Date
                ? doc.lastMessageAt.toISOString()
                : doc.lastMessageAt || new Date().toISOString(),
          });

          return {
            success: true,
            conversation: this._conversationDocToClient(doc),
            messageId,
            reply: { timestamp, contentKind },
          };
        }
      }
    }

    const conv = this.conversations.find((c) => c.id === id);
    if (!conv) throw new Error("Conversation not found");

    const outboundPhoneNumberId = conv.phoneNumberId || phoneNumberId;

    const result = await this.sendMediaMessage(
      conv.phone,
      buffer,
      mimetype || "application/octet-stream",
      originalname || "file",
      outboundPhoneNumberId,
      accessToken,
      userId,
      [conv.phoneNumberId, phoneNumberId].filter((x) => x != null && String(x).trim()),
      conv.businessAccountId || null,
      cap
    );
    const messageId = result.messages?.[0]?.id || uuidv4();
    const uploadedMediaId = result._uploadedMediaId;
    const timestamp = new Date().toISOString();
    const contentKind = this._inferOutboundContentKind(mimetype);
    const preview =
      cap.trim() || this._defaultSentMediaLabel(contentKind, originalname);

    if (!Array.isArray(conv.messages)) conv.messages = [];
    conv.messages.push({
      id: messageId,
      from: conv.phone,
      text: preview,
      timestamp,
      type: "sent",
      contentKind,
      mediaId: uploadedMediaId,
      mimeType: mimetype || "",
      fileName:
        contentKind === "document"
          ? String(originalname || "").trim()
          : "",
    });
    conv.lastMessage = preview;
    conv.timestamp = timestamp;
    conv.unread = false;
    conv.unreadCount = 0;
    conv.lastSentBy = "business";

    if (userId) {
      this._emitWhatsappInboxEvent(userId, {
        type: "message_sent",
        conversationId: conv.id,
        lastMessage: conv.lastMessage,
        timestamp: conv.timestamp,
      });
    }

    return {
      success: true,
      conversation: conv,
      messageId,
      reply: { timestamp, contentKind },
    };
  }

  async processWebhookMessage(webhookData) {
    const entry = webhookData?.entry?.[0];
    if (!entry) return;

    const webhookBusinessAccountId =
      entry.id != null && String(entry.id).trim() ? String(entry.id).trim() : null;

    let ownerUserId = null;
    let metaPhoneId = null;
    if (this._mongoReady()) {
      try {
        const firstMsgChange = (entry.changes || []).find(
          (c) => c.field === "messages" && c.value?.messages?.length
        );
        metaPhoneId = firstMsgChange?.value?.metadata?.phone_number_id || null;
        let conn = null;
        if (metaPhoneId) {
          conn = await WhatsappMarketingConnection.findOne({ phoneNumberId: metaPhoneId })
            .select("userId")
            .lean();
        }
        if (!conn?.userId && entry.id) {
          conn = await WhatsappMarketingConnection.findOne({
            businessAccountId: String(entry.id),
          })
            .select("userId")
            .lean();
        }
        if (conn?.userId) ownerUserId = conn.userId;

        if (ownerUserId && (metaPhoneId || entry.id)) {
          const $set = {};
          if (metaPhoneId) $set.phoneNumberId = metaPhoneId;
          if (entry.id) $set.businessAccountId = String(entry.id);
          await WhatsappMarketingConnection.updateOne({ userId: ownerUserId }, { $set });
        }
      } catch (e) {
        console.error("WhatsApp processWebhookMessage conn lookup:", e);
      }
    }

    let lookupContacts = this.contacts;
    if (ownerUserId && this._mongoReady()) {
      try {
        lookupContacts = await this.getContacts(ownerUserId.toString());
      } catch {
        /* keep this.contacts */
      }
    }

    const changes = entry.changes || [];
    for (const change of changes) {
      if (change.field !== "messages") continue;
      const value = change.value;
      if (!value?.messages) continue;

      const phoneNumberId = value?.metadata?.phone_number_id;

      for (const message of value.messages) {
        const from = message.from;
        const extracted = this._extractInboundPayload(message);
        const messageText = extracted.messageText;
        const messageId = extracted.messageId;
        const timestamp = extracted.timestampRaw;

        const normalizedFrom = String(from).replace(/[\s+]/g, "");
        const messageTimestamp = new Date(
          Number.parseInt(String(timestamp), 10) * 1000
        ).toISOString();

        if (ownerUserId && this._mongoReady()) {
          try {
            await this._persistInboundToDb({
              userId: ownerUserId,
              from,
              normalizedFrom,
              phoneNumberId,
              businessAccountId: webhookBusinessAccountId,
              messageText,
              messageId,
              messageTimestamp,
              lookupContacts,
              contentKind: extracted.contentKind,
              mediaId: extracted.mediaId,
              mimeType: extracted.mimeType,
              fileName: extracted.fileName,
            });
          } catch (e) {
            console.error("WhatsApp _persistInboundToDb error:", e);
          }
          continue;
        }

        let conv = this.conversations.find((c) => {
          const normalizedConvPhone = String(c.phone || "").replace(/[\s+]/g, "");
          return (
            normalizedConvPhone === normalizedFrom ||
            normalizedConvPhone.endsWith(normalizedFrom) ||
            normalizedFrom.endsWith(normalizedConvPhone)
          );
        });

        if (!conv) {
          const contact = lookupContacts.find((c) => {
            const normalizedContactPhone = String(c.phone || "").replace(/[\s+]/g, "");
            return (
              normalizedContactPhone === normalizedFrom ||
              normalizedContactPhone.endsWith(normalizedFrom) ||
              normalizedFrom.endsWith(normalizedContactPhone)
            );
          });

          conv = {
            id: uuidv4(),
            name: contact?.name || `+${from}`,
            phone: from,
            phoneNumberId: phoneNumberId || null,
            lastMessage: messageText,
            timestamp: messageTimestamp,
            unread: true,
            unreadCount: 1,
            messages: [],
          };
          this.conversations.unshift(conv);
        } else {
          if (phoneNumberId) conv.phoneNumberId = phoneNumberId;
          conv.lastMessage = messageText;
          conv.timestamp = messageTimestamp;

          const contact = lookupContacts.find((c) => {
            const normalizedContactPhone = String(c.phone || "").replace(/[\s+]/g, "");
            return (
              normalizedContactPhone === normalizedFrom ||
              normalizedContactPhone.endsWith(normalizedFrom) ||
              normalizedFrom.endsWith(normalizedContactPhone)
            );
          });
          if (contact && (!conv.name || String(conv.name).startsWith("+"))) {
            conv.name = contact.name;
          }
        }

        if (!Array.isArray(conv.messages)) conv.messages = [];
        const exists = conv.messages.some((m) => m.id === messageId);
        if (!exists) {
          conv.messages.push({
            id: messageId,
            from,
            text: messageText,
            timestamp: messageTimestamp,
            type: "received",
            contentKind: extracted.contentKind,
            mediaId: extracted.mediaId || undefined,
            mimeType: extracted.mimeType || undefined,
            fileName: extracted.fileName || undefined,
          });
          conv.unread = true;
          conv.unreadCount = Math.max(0, Number(conv.unreadCount) || 0) + 1;
        }
      }
    }
  }

  verifyWebhookSignature(payload, signature, secret) {
    if (!signature || !secret) return false;
    const hmac = crypto.createHmac("sha256", secret);
    hmac.update(payload);
    const calculated = `sha256=${hmac.digest("hex")}`;
    try {
      return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(calculated));
    } catch {
      return false;
    }
  }

  getWebhookVerifyToken() {
    return this.connection.webhookVerifyToken || "whatsapp_verify_token";
  }
}

module.exports = new WhatsAppMarketingService();


