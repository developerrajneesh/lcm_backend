const express = require("express");
const router = express.Router();
const {
  getMessages,
  getConversations,
  getAdminConversations,
  markAsRead,
} = require("../controllers/chat.controller");

// GET /api/v1/chat/messages/:conversationId - Get messages for a conversation
router.get("/messages/:conversationId", getMessages);

// GET /api/v1/chat/conversations - Get all conversations for a user
router.get("/conversations", getConversations);

// GET /api/v1/chat/admin/conversations - Get all conversations for admin
router.get("/admin/conversations", getAdminConversations);

// PUT /api/v1/chat/messages/:conversationId/read - Mark messages as read
router.put("/messages/:conversationId/read", markAsRead);

module.exports = router;

