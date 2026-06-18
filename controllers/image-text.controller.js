const mongoose = require("mongoose");
const uploadToS3 = require("../services/s3.service");
const { v4: uuidv4 } = require("uuid");

// Helper function to decode base64 to buffer
const decodeBase64 = (dataUrl) => {
  const matches = dataUrl.match(/^data:(.+);base64,(.+)$/);
  if (!matches) throw new Error("Invalid base64 image");
  return {
    mimeType: matches[1],
    buffer: Buffer.from(matches[2], "base64"),
  };
};

// Define schema for image-text data
const imageTextSchema = new mongoose.Schema(
  {
    images: [
      {
        imageUrl: { type: String }, // S3 URL (preferred)
        imageBase64: { type: String }, // Legacy base64 support
        mimeType: { type: String, default: "image/png" },
        originalWidth: { type: Number, default: 0 },
        originalHeight: { type: Number, default: 0 },
        texts: [
          {
            text: { type: String, required: true },
            x: { type: Number, required: true }, // percentage (0-1)
            y: { type: Number, required: true }, // percentage (0-1)
            fontSize: { type: Number, required: true },
            fontFamily: { type: String, default: "sans-serif" },
            color: { type: String, default: "#000000" },
            bgColor: { type: String, default: "rgba(255,255,255,0.7)" },
            borderWidth: { type: Number, default: 1 },
            borderColor: { type: String, default: "#000000" },
            borderRadius: { type: Number, default: 0 },
            bold: { type: Boolean, default: false },
            italic: { type: Boolean, default: false },
          },
        ],
      },
    ],
    category: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Category",
      default: null,
    },
  },
  { timestamps: true }
);

// Virtual to get image URL (prefer imageUrl, fallback to imageBase64)
imageTextSchema.virtual("images.image").get(function () {
  return this.imageUrl || this.imageBase64;
});

const ImageText = mongoose.model("ImageText", imageTextSchema);

/**
 * Save image with text positions
 * POST /api/v1/image-texts
 */
const saveImageTexts = async (req, res) => {
  try {
    const { images } = req.body;

    if (!images || !Array.isArray(images) || images.length === 0) {
      return res.status(400).json({
        success: false,
        error: "Images array is required",
      });
    }

    // Process images: upload base64 to S3 or use existing URL
    const processedImages = await Promise.all(
      images.map(async (img) => {
        // Validate data structure
        if (!Array.isArray(img.texts)) {
          throw new Error("Each image must have a texts array");
        }

        let imageUrl = img.imageUrl || img.imageBase64;

        // If it's base64, upload to S3
        if (imageUrl && imageUrl.startsWith("data:")) {
          try {
            const { mimeType, buffer } = decodeBase64(imageUrl);
            const fileName = `workshop-${uuidv4()}.${mimeType.split("/")[1] || "png"}`;
            const uploaded = await uploadToS3(buffer, fileName, mimeType);
            imageUrl = uploaded.url;
          } catch (err) {
            throw new Error(`Failed to upload image to S3: ${err.message}`);
          }
        }

        if (!imageUrl) {
          throw new Error("Each image must have an imageUrl or imageBase64");
        }

        return {
          imageUrl: imageUrl,
          mimeType: img.mimeType || "image/png",
          originalWidth: img.originalWidth || 0,
          originalHeight: img.originalHeight || 0,
          texts: img.texts.map((t) => ({
            text: t.text,
            x: t.x,
            y: t.y,
            fontSize: t.fontSize,
            fontFamily: t.fontFamily || "sans-serif",
            color: t.color || "#000000",
            bgColor: t.bgColor || "rgba(255,255,255,0.7)",
            borderWidth: t.borderWidth || 1,
            borderColor: t.borderColor || "#000000",
            borderRadius: t.borderRadius || 0,
            bold: t.bold || false,
            italic: t.italic || false,
          })),
        };
      })
    );

    // Get category from request body
    const { category } = req.body;

    // Create document
    const document = new ImageText({
      images: processedImages,
      category: category || null,
    });

    await document.save();

    console.log("✅ Image-text data saved to MongoDB:", document._id);

    return res.json({
      success: true,
      id: document._id.toString(),
      message: "Image-text data saved successfully",
    });
  } catch (error) {
    console.error("Error saving image-text data:", error);
    return res.status(500).json({
      success: false,
      error: "Something went wrong",
      details: error.message,
    });
  }
};

/**
 * Get image with text positions by ID
 * GET /api/v1/image-texts/:id
 */
const getImageTextsById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        error: "Invalid ID format",
      });
    }

    const document = await ImageText.findById(id)
      .populate("category", "name isActive")
      .lean();

    if (!document) {
      return res.status(404).json({
        success: false,
        error: "Image-text data not found",
      });
    }

    // Ensure images have proper URLs
    const processedImages = (document.images || []).map((img) => {
      const imageUrl = img.imageUrl || null;
      let imageBase64 = img.imageBase64 || null;
      
      // Ensure base64 has data: prefix if it's base64
      if (imageBase64 && !imageBase64.startsWith("data:") && !imageBase64.startsWith("http")) {
        imageBase64 = `data:image/png;base64,${imageBase64}`;
      }
      
      return {
        ...img,
        imageUrl: imageUrl,
        imageBase64: imageBase64,
      };
    });

    return res.json({
      success: true,
      data: {
        id: document._id.toString(),
        images: processedImages,
        createdAt: document.createdAt,
      },
    });
  } catch (error) {
    console.error("Error fetching image-text data:", error);
    return res.status(500).json({
      success: false,
      error: "Something went wrong",
      details: error.message,
    });
  }
};

/**
 * Get all saved image-text data (for mobile app)
 * GET /api/v1/image-texts
 * Returns a simplified list with thumbnails for the home screen
 */
const getAllImageTexts = async (req, res) => {
  try {
    const documents = await ImageText.find({})
      .sort({ createdAt: -1 })
      .select("images createdAt category")
      .populate("category", "name isActive")
      .lean();

    // Return simplified data for home screen (just first image as thumbnail)
    const data = documents.map((doc) => {
      const firstImage = doc.images && doc.images.length > 0 ? doc.images[0] : null;
      
      // Get thumbnail - prefer imageUrl, fallback to imageBase64
      let thumbnail = null;
      if (firstImage) {
        thumbnail = firstImage.imageUrl || firstImage.imageBase64 || null;
        // Ensure base64 has data: prefix if it's base64 (and not already a URL)
        if (thumbnail && !thumbnail.startsWith("http") && !thumbnail.startsWith("data:") && thumbnail.trim() !== "") {
          thumbnail = `data:image/png;base64,${thumbnail}`;
        }
        // If thumbnail is empty string or null, set to null
        if (!thumbnail || thumbnail.trim() === "" || thumbnail === "null") {
          thumbnail = null;
        }
      }

      return {
        id: doc._id.toString(),
        thumbnail: thumbnail,
        imageCount: doc.images?.length || 0,
        createdAt: doc.createdAt,
        category: doc.category || null,
      };
    });

    return res.json({
      success: true,
      count: data.length,
      data: data,
    });
  } catch (error) {
    console.error("Error fetching all image-text data:", error);
    return res.status(500).json({
      success: false,
      error: "Something went wrong",
      details: error.message,
    });
  }
};

/**
 * Delete image-text data by ID
 * DELETE /api/v1/image-texts/:id
 */
const deleteImageTexts = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        error: "Invalid ID format",
      });
    }

    const document = await ImageText.findByIdAndDelete(id);

    if (!document) {
      return res.status(404).json({
        success: false,
        error: "Image-text data not found",
      });
    }

    console.log("✅ Image-text data deleted from MongoDB:", id);

    return res.json({
      success: true,
      message: "Image-text data deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting image-text data:", error);
    return res.status(500).json({
      success: false,
      error: "Something went wrong",
      details: error.message,
    });
  }
};

/**
 * Update image-text data by ID
 * PUT /api/v1/image-texts/:id
 */
const updateImageTexts = async (req, res) => {
  try {
    const { id } = req.params;
    const { images, category } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        error: "Invalid ID format",
      });
    }

    if (!images || !Array.isArray(images) || images.length === 0) {
      return res.status(400).json({
        success: false,
        error: "Images array is required",
      });
    }

    // Process images: upload base64 to S3 or use existing URL
    const processedImages = await Promise.all(
      images.map(async (img) => {
        if (!Array.isArray(img.texts)) {
          throw new Error("Each image must have a texts array");
        }

        let imageUrl = img.imageUrl || img.imageBase64;

        // If it's base64, upload to S3
        if (imageUrl && imageUrl.startsWith("data:")) {
          try {
            const { mimeType, buffer } = decodeBase64(imageUrl);
            const fileName = `workshop-${uuidv4()}.${mimeType.split("/")[1] || "png"}`;
            const uploaded = await uploadToS3(buffer, fileName, mimeType);
            imageUrl = uploaded.url;
          } catch (err) {
            throw new Error(`Failed to upload image to S3: ${err.message}`);
          }
        }

        if (!imageUrl) {
          throw new Error("Each image must have an imageUrl or imageBase64");
        }

        return {
          imageUrl: imageUrl,
          mimeType: img.mimeType || "image/png",
          originalWidth: img.originalWidth || 0,
          originalHeight: img.originalHeight || 0,
          texts: img.texts.map((t) => ({
            text: t.text,
            x: t.x,
            y: t.y,
            fontSize: t.fontSize,
            fontFamily: t.fontFamily || "sans-serif",
            color: t.color || "#000000",
            bgColor: t.bgColor || "rgba(255,255,255,0.7)",
            borderWidth: t.borderWidth || 1,
            borderColor: t.borderColor || "#000000",
            borderRadius: t.borderRadius || 0,
            bold: t.bold || false,
            italic: t.italic || false,
          })),
        };
      })
    );

    const updateData = { images: processedImages };
    if (category !== undefined) {
      updateData.category = category || null;
    }

    const document = await ImageText.findByIdAndUpdate(
      id,
      updateData,
      { new: true, runValidators: true }
    )
      .populate("category", "name isActive");

    if (!document) {
      return res.status(404).json({
        success: false,
        error: "Image-text data not found",
      });
    }

    console.log("✅ Image-text data updated in MongoDB:", id);

    return res.json({
      success: true,
      id: document._id.toString(),
      message: "Image-text data updated successfully",
    });
  } catch (error) {
    console.error("Error updating image-text data:", error);
    return res.status(500).json({
      success: false,
      error: "Something went wrong",
      details: error.message,
    });
  }
};

module.exports = {
  saveImageTexts,
  getImageTextsById,
  getAllImageTexts,
  deleteImageTexts,
  updateImageTexts,
};

