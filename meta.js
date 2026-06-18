import express from "express";
import axios from "axios";
import dotenv from "dotenv";

dotenv.config();
const app = express();
app.use(express.json());

const GRAPH = process.env.META_GRAPH_URL;
const VERSION = process.env.META_API_VERSION;

/**
 * CREATE WHATSAPP ADSET
 * payload comes from frontend
 */
app.post("/create-whatsapp-adset", async (req, res) => {
  try {
    const {
      accessToken,
      adAccountId,
      campaignId,
      name,
      dailyBudget,
      pageId,
      whatsappNumber,
      targeting,
      status,
    } = req.body;

    // 🔒 Basic validation
    if (
      !accessToken ||
      !adAccountId ||
      !campaignId ||
      !pageId ||
      !whatsappNumber
    ) {
      return res.status(400).json({
        success: false,
        message: "Missing required fields",
      });
    }

    // ❗ WhatsApp ads = Facebook only
    const whatsappTargeting = {
      ...targeting,
      publisher_platforms: ["facebook"],
      facebook_positions: ["feed", "video_feeds"],
    };

    delete whatsappTargeting.instagram_positions;

    const url = `${GRAPH}/${VERSION}/${adAccountId}/adsets`;

    const metaPayload = {
      name,
      campaign_id: campaignId,
      daily_budget: dailyBudget,
      billing_event: "IMPRESSIONS",
      optimization_goal: "CONVERSATIONS",
      bid_strategy: "LOWEST_COST_WITHOUT_CAP",
      destination_type: "WHATSAPP",

      promoted_object: {
        page_id: pageId,
        whatsapp_number: whatsappNumber,
      },

      targeting: whatsappTargeting,
      status: status || "PAUSED",
    };

    const response = await axios.post(url, metaPayload, {
      params: { access_token: accessToken },
    });

    res.json({
      success: true,
      adset: response.data,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error?.response?.data || error.message,
    });
  }
});

app.listen(8000, () => {
  console.log(`🚀 Server running on port ${process.env.PORT}`);
});
