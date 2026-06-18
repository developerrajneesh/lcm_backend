const express = require("express");
const router = express.Router();
const walletController = require("../controllers/wallet.controller");

// Get wallet by user ID
router.get("/:userId", walletController.getWallet);

// Get wallet balance
router.get("/:userId/balance", walletController.getBalance);

// Get wallet transactions
router.get("/:userId/transactions", walletController.getTransactions);

// Add funds to wallet (Credit)
router.post("/:userId/add-funds", walletController.addFunds);

// Deduct funds from wallet (Debit)
router.post("/:userId/deduct-funds", walletController.deductFunds);

// Create pending transaction
router.post("/:userId/transactions", walletController.createPendingTransaction);

// Update transaction status
router.put("/:userId/transactions/:transactionId/status", walletController.updateTransactionStatus);

module.exports = router;

