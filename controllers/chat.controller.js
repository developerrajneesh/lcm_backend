const mongoose = require("mongoose");
const ChatMessage = require("../model/chat.model");
const User = require("../model/user.model");

// Get messages for a conversation
exports.getMessages = async (req, res) => {
  try {
    const { conversationId } = req.params;
    const userId = req.headers["user-id"];

    if (!conversationId) {
      return res.status(400).json({
        success: false,
        error: "Conversation ID is required",
      });
    }

    // Verify user is part of this conversation
    const messageIds = conversationId.split("_");
    if (!messageIds.includes(userId)) {
      return res.status(403).json({
        success: false,
        error: "Unauthorized access to this conversation",
      });
    }

    const messages = await ChatMessage.find({ conversationId })
      .populate("senderId", "name email profileImage")
      .populate("receiverId", "name email profileImage")
      .sort({ createdAt: 1 });

    res.json({
      success: true,
      data: messages,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch messages",
    });
  }
};

// Get all conversations for a user
exports.getConversations = async (req, res) => {
  try {
    const userId = req.headers["user-id"];

    if (!userId) {
      return res.status(401).json({
        success: false,
        error: "User ID is required",
      });
    }

    // Get all unique conversation IDs where user is sender or receiver
    const conversations = await ChatMessage.aggregate([
      {
        $match: {
          $or: [
            { senderId: new mongoose.Types.ObjectId(userId) },
            { receiverId: new mongoose.Types.ObjectId(userId) }
          ],
        },
      },
      {
        $group: {
          _id: "$conversationId",
          lastMessage: { $max: "$createdAt" },
          unreadCount: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$receiverId", new mongoose.Types.ObjectId(userId)] },
                    { $eq: ["$isRead", false] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
      { $sort: { lastMessage: -1 } },
    ]);

    // Get the other user's info for each conversation
    const conversationsWithUsers = await Promise.all(
      conversations.map(async (conv) => {
        const messageIds = conv._id.split("_");
        const otherUserId = messageIds.find((id) => id !== userId);
        
        if (otherUserId) {
          const otherUser = await User.findById(otherUserId).select("name email profileImage role");
          return {
            conversationId: conv._id,
            otherUser,
            lastMessage: conv.lastMessage,
            unreadCount: conv.unreadCount,
          };
        }
        return null;
      })
    );

    res.json({
      success: true,
      data: conversationsWithUsers.filter((c) => c !== null),
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch conversations",
    });
  }
};

// Get conversations for admin (shows all user conversations)
exports.getAdminConversations = async (req, res) => {
  try {
    const adminId = req.headers["user-id"];

    if (!adminId) {
      return res.status(401).json({
        success: false,
        error: "User ID is required",
      });
    }

    // Verify user is admin
    const admin = await User.findById(adminId);
    if (!admin || admin.role !== "admin") {
      return res.status(403).json({
        success: false,
        error: "Admin access required",
      });
    }

    // Get all conversations where admin is sender or receiver
    const conversations = await ChatMessage.aggregate([
      {
        $match: {
          $or: [
            { senderId: new mongoose.Types.ObjectId(adminId) },
            { receiverId: new mongoose.Types.ObjectId(adminId) }
          ],
        },
      },
      {
        $group: {
          _id: "$conversationId",
          lastMessage: { $max: "$createdAt" },
          lastMessageText: { $last: "$message" },
          unreadCount: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$receiverId", new mongoose.Types.ObjectId(adminId)] },
                    { $eq: ["$isRead", false] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
      { $sort: { lastMessage: -1 } },
    ]);

    // Get the other user's info for each conversation
    const conversationsWithUsers = await Promise.all(
      conversations.map(async (conv) => {
        const messageIds = conv._id.split("_");
        const otherUserId = messageIds.find((id) => id !== adminId);
        
        if (otherUserId) {
          const otherUser = await User.findById(otherUserId).select("name email profileImage role");
          // Get the last message details
          const lastMsg = await ChatMessage.findOne({ conversationId: conv._id })
            .sort({ createdAt: -1 })
            .populate("senderId", "name email profileImage")
            .populate("receiverId", "name email profileImage");
          
          return {
            conversationId: conv._id,
            user: otherUser,
            lastMessage: lastMsg ? {
              message: lastMsg.message,
              createdAt: lastMsg.createdAt,
              sender: lastMsg.senderId,
            } : null,
            unreadCount: conv.unreadCount,
          };
        }
        return null;
      })
    );

    res.json({
      success: true,
      data: conversationsWithUsers.filter((c) => c !== null),
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch conversations",
    });
  }
};

// Mark messages as read
exports.markAsRead = async (req, res) => {
  try {
    const { conversationId } = req.params;
    const userId = req.headers["user-id"];

    if (!conversationId || !userId) {
      return res.status(400).json({
        success: false,
        error: "Conversation ID and User ID are required",
      });
    }

    await ChatMessage.updateMany(
      {
        conversationId,
        receiverId: userId,
        isRead: false,
      },
      {
        $set: { isRead: true },
      }
    );

    res.json({
      success: true,
      message: "Messages marked as read",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message || "Failed to mark messages as read",
    });
  }
};

