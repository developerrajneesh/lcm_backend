const axios = require("axios");

/**
 * Proxy endpoint to serve images from S3 or external URLs
 * This avoids CORS issues by serving images through the backend
 * GET /api/v1/image-proxy?url=<encoded-image-url>
 */
const proxyImage = async (req, res) => {
  try {
    const { url } = req.query;

    if (!url) {
      return res.status(400).json({
        success: false,
        error: "URL parameter is required",
      });
    }

    // Decode the URL if it's encoded
    const imageUrl = decodeURIComponent(url);

    // Validate URL
    if (!imageUrl.startsWith("http://") && !imageUrl.startsWith("https://") && !imageUrl.startsWith("data:")) {
      return res.status(400).json({
        success: false,
        error: "Invalid URL format",
      });
    }

    // Handle base64 images
    if (imageUrl.startsWith("data:")) {
      const matches = imageUrl.match(/^data:(.+);base64,(.+)$/);
      if (!matches) {
        return res.status(400).json({
          success: false,
          error: "Invalid base64 image format",
        });
      }

      const mimeType = matches[1];
      const base64Data = matches[2];
      const buffer = Buffer.from(base64Data, "base64");

      res.setHeader("Content-Type", mimeType);
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Cache-Control", "public, max-age=31536000");
      return res.send(buffer);
    }

    // Fetch image from external URL (S3, etc.)
    try {
      const response = await axios.get(imageUrl, {
        responseType: "arraybuffer",
        timeout: 10000,
        headers: {
          "User-Agent": "Mozilla/5.0",
        },
      });

      // Determine content type
      const contentType = response.headers["content-type"] || "image/png";

      // Set CORS headers
      res.setHeader("Content-Type", contentType);
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Methods", "GET");
      res.setHeader("Cache-Control", "public, max-age=31536000");

      // Send the image buffer
      return res.send(Buffer.from(response.data));
    } catch (fetchError) {
      console.error("Error fetching image:", fetchError.message);
      return res.status(500).json({
        success: false,
        error: "Failed to fetch image",
        details: fetchError.message,
      });
    }
  } catch (error) {
    console.error("Image proxy error:", error);
    return res.status(500).json({
      success: false,
      error: "Something went wrong",
      details: error.message,
    });
  }
};

module.exports = {
  proxyImage,
};

