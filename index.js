require("dotenv").config();
const express = require("express");
const mongoose = require("mongoose");
const bodyParser = require("body-parser");
const http = require("http");
const { Server } = require("socket.io");
const MainRoutes = require("./routes/index");
const ChatMessage = require("./model/chat.model");
const User = require("./model/user.model");
const cors = require("cors");
const path = require("path");
const fs = require("fs");
const dns = require("dns");
dns.setDefaultResultOrder("ipv4first");

// Export io for use in other modules
global.io = null;

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"],
  },
});

// Make io globally available
global.io = io;
// Middleware
const TEN_GB = "10240mb";
const rawBodyMiddleware = require("./middlewares/rawBody.middleware");

// Add raw body middleware BEFORE body parsers for webhook route
app.use(rawBodyMiddleware);

app.use(bodyParser.json({ limit: TEN_GB }));
app.use(bodyParser.urlencoded({ extended: true, limit: TEN_GB }));

// Or using Express built-in parser
app.use(express.json({ limit: TEN_GB }));
app.use(express.urlencoded({ extended: true, limit: TEN_GB }));
app.use(bodyParser.json());

// CORS configuration - allow credentials for authenticated requests
app.use(
  cors({
    origin: function (origin, callback) {
      // Allow requests with no origin (like mobile apps or curl requests)
      if (!origin) return callback(null, true);

      // Allow localhost for development
      if (origin.includes("localhost") || origin.includes("127.0.0.1")) {
        return callback(null, true);
      }

      // Allow your production frontend URL
      const allowedOrigins = [
        "http://localhost:5173",
        "http://localhost:3000",
        "http://localhost:5174",
        process.env.FRONTEND_URL,
        process.env.DASHBOARD_URL,
      ].filter(Boolean);

      if (allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        // Allow all origins for now (you can restrict this in production)
        callback(null, true);
      }
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "x-fb-access-token",
      "user-id",
      // WhatsApp Marketing API (browser preflight requires these on cross-origin requests)
      "whatsapp_phone_number_id",
      "whatsapp_access_token",
      "whatsapp_business_account_id",
    ],
  }),
);

// Serve static files from public folder
app.use(express.static("public"));

// APK Download route
app.get("/download/lcm.apk", (req, res) => {
  const filePath = path.join(__dirname, "public", "LCM.apk");

  if (fs.existsSync(filePath)) {
    res.setHeader("Content-Type", "application/vnd.android.package-archive");
    res.setHeader("Content-Disposition", "attachment; filename=LCM.apk");
    res.sendFile(filePath);
  } else {
    res.status(404).json({ error: "APK file not found" });
  }
});

if (process.env.DNS_SERVERS) {
  const servers = process.env.DNS_SERVERS.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (servers.length > 0) {
    dns.setServers(servers);
    // MongoDB driver uses dns.promises.* internally in newer Node versions.
    if (dns.promises && typeof dns.promises.setServers === "function") {
      dns.promises.setServers(servers);
    }
    console.log(`Using custom DNS servers for lookups: ${servers.join(", ")}`);
  }
}
// Routes
app.use("/api/v1", MainRoutes);

// MongoDB connection (required for auth/OTP/user features)
const MONGODB_URI =
  process.env.MONGODB_URI || process.env.MONGO_URI || process.env.DATABASE_URL;

if (MONGODB_URI) {
  mongoose
    .connect(MONGODB_URI)
    .then(async () => {
      console.log("✅ MongoDB connected");
      try {
        const { ensureDefaultPlans } = require("./services/subscriptionPlan.service");
        await ensureDefaultPlans();
      } catch (e) {
        console.warn("Subscription plan seed:", e.message);
      }
    })
    .catch((err) => console.error("❌ MongoDB connection error:", err.message));
} else {
  console.warn(
    "⚠️  MongoDB not configured (set MONGODB_URI). Auth/OTP APIs may not work.",
  );
}

// Socket.IO connection handling
io.on("connection", (socket) => {
  console.log("User connected:", socket.id);

  // User joins their room (must match io.to(String(userId)) from server emits)
  socket.on("join", (userId) => {
    const room =
      userId != null && typeof userId === "object" && typeof userId.toString === "function"
        ? String(userId.toString()).trim()
        : String(userId ?? "").trim();
    if (room) {
      socket.join(room);
      console.log(`Socket ${socket.id} joined room ${room}`);
    }
  });

  // Handle sending messages
  socket.on("send_message", async (data) => {
    try {
      const { senderId, receiverId, message, conversationId } = data;

      if (!senderId || !receiverId || !message || !conversationId) {
        socket.emit("error", { message: "Missing required fields" });
        return;
      }

      // Create message in database
      const chatMessage = new ChatMessage({
        senderId,
        receiverId,
        message: message.trim(),
        conversationId,
        isRead: false,
      });

      await chatMessage.save();

      // Populate sender and receiver
      await chatMessage.populate("senderId", "name email profileImage");
      await chatMessage.populate("receiverId", "name email profileImage");

      // Emit to sender (confirmation)
      socket.emit("message_sent", {
        success: true,
        data: chatMessage,
      });

      // Emit to receiver
      io.to(receiverId).emit("receive_message", {
        success: true,
        data: chatMessage,
      });
    } catch (error) {
      console.error("Error sending message:", error);
      socket.emit("error", {
        message: error.message || "Failed to send message",
      });
    }
  });

  socket.on("disconnect", () => {
    console.log("User disconnected:", socket.id);
  });
});

// Server
const PORT = process.env.PORT || 5000;
server.listen(PORT, () => console.log(`✅ Server running on port ${PORT}`));

const axios = require("axios");
const { FB_GRAPH_BASE } = process.env;

/**
 * Create a Facebook Campaign
 * @param {string} adAccountId - Ad account id (act_123...)
 * @param {string} accessToken - Facebook access token
 * @param {object} options - Campaign fields { name, objective, status, special_ad_categories }
 */
async function createCampaign(adAccountId, accessToken, options = {}) {
  try {
    if (!adAccountId || !accessToken) {
      throw new Error("Missing adAccountId or accessToken");
    }

    // Always ensure act_ prefix
    const actId = String(adAccountId).startsWith("act_")
      ? String(adAccountId)
      : `act_${adAccountId}`;

    // Default values
    const {
      name = "New Campaign",
      objective = "OUTCOME_TRAFFIC",
      status = "PAUSED",
      special_ad_categories = ["NONE"],
    } = options;

    // Build form-data
    const formData = new URLSearchParams();
    formData.append("name", name);
    formData.append("objective", objective);
    formData.append("status", status);
    formData.append(
      "special_ad_categories",
      JSON.stringify(special_ad_categories),
    );
    formData.append("access_token", accessToken);

    console.log("👉 Sending to FB:", formData.toString());

    // Send to Graph API
    const { data } = await axios.post(
      `https://graph.facebook.com/v23.0/${actId}/campaigns`,
      formData.toString(),
      {
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
      },
    );

    return data;
  } catch (err) {
    console.error(
      "❌ Campaign creation failed:",
      err.response?.data || err.message,
    );
    throw err;
  }
}
const accessToken =
  "EAANJu1pRTNgBPDqzURpG9wI8MGZCZBThS1q31LKvZBUYv01KedUPZBcUjo1XGqE0vr3ZA5UpYkLDoLUuZAyAOgbFGafq4fkvaZBZAucRQYFLardCS2kXtAiCeWXvwvtmari1diYHdP6ZAn7xGwN0a3glurwtyPwfEwZAYlGslWZAMvQ4Lru4vDlkKlcV3xJchYNnWxZBVi2G2ZAgM6simMF2sOArMPGkfkRu5bWTWCAINxuTSVyhQtMl6I5ZBsfgZDZD";
const testcreateCampaign = async () => {
  try {
    const campaign = await createCampaign("act_877865649085211", accessToken, {
      name: "My Test Campaign",
      objective: "OUTCOME_TRAFFIC",
      status: "PAUSED",
      special_ad_categories: [],
    });

    console.log(campaign);
  } catch (err) {}
};
// testcreateCampaign();

// ====================================================================
