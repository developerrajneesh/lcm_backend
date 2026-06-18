const express = require("express");
const router = express.Router();
const {
  createAd,
  updateAd,
  getAllAds,
  getAdById,
  pauseAd,
  activateAd,
  deleteAd,
  getAdInsights,
  getPages,
  uploadImage,
  uploadVideo,
  uploadImageToS3,
  generateRedirectPage,
} = require("../controllers/meta/ad.controller");

router.post("/", createAd);
router.patch("/:adId", updateAd);
router.get("/all", getAllAds);
router.get("/pages", getPages);
router.post("/upload-image", uploadImage);
router.post("/upload-video", uploadVideo);
router.post("/upload-image-s3", uploadImageToS3);
router.get("/redirect-page", generateRedirectPage);
router.get("/:adId", getAdById);
router.get("/:adId/insights", getAdInsights);
router.post("/:adId/pause", pauseAd);
router.post("/:adId/activate", activateAd);
router.delete("/:adId", deleteAd);

module.exports = router;

