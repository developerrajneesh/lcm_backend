const express = require("express");
const axios = require("axios");
const multer = require("multer");
const fs = require("fs");
const FormData = require("form-data");

const app = express();
const PORT = 6000;

// Multer config for file upload
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, "uploads/");
  },
  filename: (req, file, cb) => {
    cb(null, Date.now() + "_" + file.originalname);
  },
});
const upload = multer({ storage });

// Simple health check
app.get("/", (req, res) => {
  res.send("Meta Ads Image Upload API Running");
});

// POST endpoint to upload image to Meta
app.post("/upload-image", upload.single("image"), async (req, res) => {
  const { access_token, ad_account_id } = req.body;

  if (!access_token || !ad_account_id || !req.file) {
    return res.status(400).json({ error: "Missing required fields" });
  }

  try {
    const formData = new FormData();
    formData.append("access_token", access_token);
    formData.append("filename", fs.createReadStream(req.file.path));

    const response = await axios.post(
      `https://graph.facebook.com/v24.0/act_${ad_account_id}/adimages`,
      formData,
      {
        headers: formData.getHeaders(),
      }
    );

    // Delete local file after upload
    fs.unlinkSync(req.file.path);

    res.json({
      message: "Image uploaded successfully",
      data: response.data,
    });
  } catch (error) {
    console.error(error.response?.data || error.message);
    res.status(500).json({
      error: error.response?.data || "Something went wrong",
    });
  }
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
