const express = require("express");
const router = express.Router();
const {
  getUserNotifications,
  markAsRead,
  markAllAsRead,
  deleteNotification,
  getUnreadCount,
} = require("../controllers/notification.controller");

// Get user's notifications
router.get("/", getUserNotifications);
router.get("/user/:userId", getUserNotifications);
router.get("/unread-count", getUnreadCount);
router.get("/unread-count/:userId", getUnreadCount);

// Mark notification as read
router.put("/:id/read", markAsRead);

// Mark all as read
router.put("/read-all", markAllAsRead);

// Delete notification
router.delete("/:id", deleteNotification);

module.exports = router;

