const express = require("express");
const router = express.Router();
const tokenExchangeController = require("../controllers/token-exchange.controller");

// Exchange short-lived token for long-lived token
router.post("/exchange-token", tokenExchangeController.exchangeToken);

module.exports = router;

