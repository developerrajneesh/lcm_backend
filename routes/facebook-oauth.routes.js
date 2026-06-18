const express = require("express");
const router = express.Router();
const facebookOAuthController = require("../controllers/facebook-oauth.controller");

// Facebook OAuth callback route
router.get("/facebook-callback", facebookOAuthController.handleFacebookCallback);
router.post("/facebook-callback", facebookOAuthController.handleFacebookCallback);

module.exports = router;

