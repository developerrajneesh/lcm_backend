const express = require("express");
const router = express.Router();
const { proxyImage } = require("../controllers/image-proxy.controller");

router.get("/", proxyImage);

module.exports = router;

