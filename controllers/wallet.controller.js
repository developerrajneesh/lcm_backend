const Wallet = require("../model/wallet.model");

// Get wallet by user ID
exports.getWallet = async (req, res) => {
  try {
    const { userId } = req.params;

    let wallet = await Wallet.findOne({ userId }).populate("userId", "name email");

    if (!wallet) {
      // Create wallet if it doesn't exist
      wallet = new Wallet({
        userId,
        balance: 0,
        transactions: [],
      });
      await wallet.save();
      wallet = await Wallet.findOne({ userId }).populate("userId", "name email");
    }

    res.json({
      success: true,
      data: wallet,
    });
  } catch (error) {
    console.error("Error fetching wallet:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch wallet",
    });
  }
};

// Get wallet transactions
exports.getTransactions = async (req, res) => {
  try {
    const { userId } = req.params;
    const { page = 1, limit = 20, type, status } = req.query;

    const wallet = await Wallet.findOne({ userId });

    if (!wallet) {
      return res.status(404).json({
        success: false,
        error: "Wallet not found",
      });
    }

    let transactions = wallet.transactions || [];

    // Filter by type if provided
    if (type) {
      transactions = transactions.filter((t) => t.type === type);
    }

    // Filter by status if provided
    if (status) {
      transactions = transactions.filter((t) => t.status === status);
    }

    // Sort by date (newest first)
    transactions.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    // Pagination
    const startIndex = (page - 1) * limit;
    const endIndex = startIndex + parseInt(limit);
    const paginatedTransactions = transactions.slice(startIndex, endIndex);

    res.json({
      success: true,
      data: {
        transactions: paginatedTransactions,
        total: transactions.length,
        page: parseInt(page),
        limit: parseInt(limit),
        totalPages: Math.ceil(transactions.length / limit),
      },
    });
  } catch (error) {
    console.error("Error fetching transactions:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch transactions",
    });
  }
};

// Add funds to wallet (Credit)
exports.addFunds = async (req, res) => {
  try {
    const { userId } = req.params;
    const { amount, description, paymentMethod, paymentId, referenceId, metadata } = req.body;

    if (!amount || amount <= 0) {
      return res.status(400).json({
        success: false,
        error: "Invalid amount",
      });
    }

    let wallet = await Wallet.findOne({ userId });

    if (!wallet) {
      wallet = new Wallet({
        userId,
        balance: 0,
        transactions: [],
      });
    }

    // Create transaction
    const transaction = {
      type: "credit",
      amount: parseFloat(amount),
      description: description || "Funds added to wallet",
      status: "completed",
      paymentMethod: paymentMethod || "other",
      paymentId: paymentId || "",
      referenceId: referenceId || "",
      metadata: metadata || {},
    };

    // Update balance
    wallet.balance += parseFloat(amount);
    wallet.transactions.push(transaction);
    wallet.lastTransactionAt = new Date();

    await wallet.save();

    res.json({
      success: true,
      message: "Funds added successfully",
      data: {
        wallet: wallet,
        transaction: transaction,
      },
    });
  } catch (error) {
    console.error("Error adding funds:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to add funds",
    });
  }
};

// Deduct funds from wallet (Debit)
exports.deductFunds = async (req, res) => {
  try {
    const { userId } = req.params;
    const { amount, description, paymentMethod, referenceId, metadata } = req.body;

    if (!amount || amount <= 0) {
      return res.status(400).json({
        success: false,
        error: "Invalid amount",
      });
    }

    const wallet = await Wallet.findOne({ userId });

    if (!wallet) {
      return res.status(404).json({
        success: false,
        error: "Wallet not found",
      });
    }

    if (wallet.balance < amount) {
      return res.status(400).json({
        success: false,
        error: "Insufficient balance",
      });
    }

    // Create transaction
    const transaction = {
      type: "debit",
      amount: parseFloat(amount),
      description: description || "Funds deducted from wallet",
      status: "completed",
      paymentMethod: paymentMethod || "wallet",
      referenceId: referenceId || "",
      metadata: metadata || {},
    };

    // Update balance
    wallet.balance -= parseFloat(amount);
    wallet.transactions.push(transaction);
    wallet.lastTransactionAt = new Date();

    await wallet.save();

    res.json({
      success: true,
      message: "Funds deducted successfully",
      data: {
        wallet: wallet,
        transaction: transaction,
      },
    });
  } catch (error) {
    console.error("Error deducting funds:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to deduct funds",
    });
  }
};

// Create pending transaction (for payment processing)
exports.createPendingTransaction = async (req, res) => {
  try {
    const { userId } = req.params;
    const { type, amount, description, paymentMethod, paymentId, referenceId, metadata } = req.body;

    if (!amount || amount <= 0) {
      return res.status(400).json({
        success: false,
        error: "Invalid amount",
      });
    }

    if (type === "debit") {
      const wallet = await Wallet.findOne({ userId });
      if (!wallet || wallet.balance < amount) {
        return res.status(400).json({
          success: false,
          error: "Insufficient balance",
        });
      }
    }

    let wallet = await Wallet.findOne({ userId });

    if (!wallet) {
      wallet = new Wallet({
        userId,
        balance: 0,
        transactions: [],
      });
    }

    const transaction = {
      type: type || "debit",
      amount: parseFloat(amount),
      description: description || "Transaction",
      status: "pending",
      paymentMethod: paymentMethod || "other",
      paymentId: paymentId || "",
      referenceId: referenceId || "",
      metadata: metadata || {},
    };

    wallet.transactions.push(transaction);
    wallet.lastTransactionAt = new Date();

    await wallet.save();

    const savedTransaction = wallet.transactions[wallet.transactions.length - 1];

    res.json({
      success: true,
      message: "Pending transaction created",
      data: {
        transaction: savedTransaction,
      },
    });
  } catch (error) {
    console.error("Error creating pending transaction:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to create transaction",
    });
  }
};

// Update transaction status
exports.updateTransactionStatus = async (req, res) => {
  try {
    const { userId, transactionId } = req.params;
    const { status } = req.body;

    if (!["pending", "completed", "failed", "cancelled"].includes(status)) {
      return res.status(400).json({
        success: false,
        error: "Invalid status",
      });
    }

    const wallet = await Wallet.findOne({ userId });

    if (!wallet) {
      return res.status(404).json({
        success: false,
        error: "Wallet not found",
      });
    }

    const transaction = wallet.transactions.id(transactionId);

    if (!transaction) {
      return res.status(404).json({
        success: false,
        error: "Transaction not found",
      });
    }

    const oldStatus = transaction.status;
    const wasPending = oldStatus === "pending";
    const isCompleted = status === "completed";
    const isFailedOrCancelled = ["failed", "cancelled"].includes(status);

    // Update transaction status
    transaction.status = status;

    // If transaction is being completed and was pending, update balance
    if (wasPending && isCompleted) {
      if (transaction.type === "credit") {
        wallet.balance += transaction.amount;
      } else if (transaction.type === "debit") {
        if (wallet.balance >= transaction.amount) {
          wallet.balance -= transaction.amount;
        } else {
          return res.status(400).json({
            success: false,
            error: "Insufficient balance to complete transaction",
          });
        }
      }
    }

    // If transaction is being failed/cancelled and was pending, no balance change needed
    // (balance was never updated for pending transactions)

    wallet.lastTransactionAt = new Date();
    await wallet.save();

    res.json({
      success: true,
      message: "Transaction status updated",
      data: {
        transaction: transaction,
        wallet: wallet,
      },
    });
  } catch (error) {
    console.error("Error updating transaction status:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to update transaction status",
    });
  }
};

// Get wallet balance
exports.getBalance = async (req, res) => {
  try {
    const { userId } = req.params;

    let wallet = await Wallet.findOne({ userId });

    if (!wallet) {
      wallet = new Wallet({
        userId,
        balance: 0,
        transactions: [],
      });
      await wallet.save();
    }

    res.json({
      success: true,
      data: {
        balance: wallet.balance,
        currency: wallet.currency,
      },
    });
  } catch (error) {
    console.error("Error fetching balance:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch balance",
    });
  }
};

