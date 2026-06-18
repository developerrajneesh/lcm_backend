const Template = require("../model/template.model");
const uploadToS3 = require("../services/s3.service");

const decodeBase64 = (dataUrl) => {
  const matches = dataUrl.match(/^data:(.+);base64,(.+)$/);
  if (!matches) throw new Error("Invalid base64 image");
  return {
    mimeType: matches[1],
    buffer: Buffer.from(matches[2], "base64"),
  };
};

exports.createTemplate = async (req, res) => {
  try {
    const { id, image, elements = [], dimensions } = req.body;

    // Upload main image to S3
    let mainImageUrl = "";
    if (image?.startsWith("data:")) {
      const { mimeType, buffer } = decodeBase64(image);
      const uploaded = await uploadToS3(buffer, `${id}-main.png`, mimeType);
      mainImageUrl = uploaded.url;
    } else {
      mainImageUrl = image;
    }

    // Process image elements
    const processedElements = await Promise.all(
      elements.map(async (el) => {
        if (el.type === "image" && el.content?.startsWith("data:")) {
          const { mimeType, buffer } = decodeBase64(el.content);
          const uploaded = await uploadToS3(buffer, `${el.id}.png`, mimeType);
          return { ...el, content: uploaded.url };
        }
        return el;
      })
    );

    const template = new Template({
      id,
      image: mainImageUrl,
      elements: processedElements,
      createdAt: new Date(),
      dimensions,
    });

    const saved = await template.save();
    res.status(201).json(saved);
  } catch (err) {
    console.error("Create Template Error:", err.message);
    res.status(500).json({ error: err.message });
  }
};

exports.getAllTemplates = async (req, res) => {
  try {
    const templates = await Template.find().sort({ createdAt: -1 });
    res.json(templates);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

exports.getTemplateById = async (req, res) => {
  try {
    const template = await Template.findOne({ _id: req.params.id });
    if (!template) return res.status(404).json({ error: "Not found" });
    res.json(template);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

exports.deleteTemplate = async (req, res) => {
  try {
    const deleted = await Template.findOneAndDelete({ _id: req.params.id });
    if (!deleted) return res.status(404).json({ error: "Not found" });
    res.json({ message: "Deleted successfully" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
