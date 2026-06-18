const express = require('express');
const router = express.Router();
const FCMNotificationService = require('../services/FCMNotification');

// Helper functions for standard response format
function success(res, data, statusCode = 200) {
  return res.status(statusCode).json({ success: true, data });
}

function handleError(res, error, statusCode = 500) {
  console.error('FCM Notification Error:', error);
  return res.status(statusCode).json({
    success: false,
    error: error.message || 'Internal server error',
  });
}

/**
 * POST /api/fcm/register
 * Register a device token for push notifications
 * Body: { deviceToken, platform, userId (optional) }
 */
router.post('/register', async (req, res) => {
  try {
    const { deviceToken, platform, userId } = req.body;

    if (!deviceToken) {
      return res.status(400).json({
        success: false,
        error: 'deviceToken is required',
      });
    }

    const result = await FCMNotificationService.registerToken(
      deviceToken,
      platform || 'android',
      userId || null
    );

    return success(res, result, 201);
  } catch (error) {
    return handleError(res, error);
  }
});

/**
 * GET /api/fcm/check/:deviceToken
 * Check if a token exists in the database
 */
router.get('/check/:deviceToken', async (req, res) => {
  try {
    const { deviceToken } = req.params;

    if (!deviceToken) {
      return res.status(400).json({
        success: false,
        error: 'deviceToken is required',
      });
    }

    const tokenDoc = await FCMNotificationService.checkTokenExists(deviceToken);
    
    if (!tokenDoc) {
      return success(res, { exists: false, token: null });
    }

    return success(res, { 
      exists: true, 
      token: {
        deviceToken: tokenDoc.deviceToken,
        userId: tokenDoc.userId,
        platform: tokenDoc.platform,
        createdAt: tokenDoc.createdAt,
        updatedAt: tokenDoc.updatedAt,
      }
    });
  } catch (error) {
    return handleError(res, error);
  }
});

/**
 * POST /api/fcm/update-user-id
 * Update userId for an existing token
 * Body: { deviceToken, userId }
 */
router.post('/update-user-id', async (req, res) => {
  try {
    const { deviceToken, userId } = req.body;

    if (!deviceToken || !userId) {
      return res.status(400).json({
        success: false,
        error: 'deviceToken and userId are required',
      });
    }

    const result = await FCMNotificationService.updateTokenUserId(deviceToken, userId);
    return success(res, result);
  } catch (error) {
    return handleError(res, error);
  }
});

/**
 * POST /api/fcm/unregister
 * Unregister a device token
 * Body: { deviceToken }
 */
router.post('/unregister', async (req, res) => {
  try {
    const { deviceToken } = req.body;

    if (!deviceToken) {
      return res.status(400).json({
        success: false,
        error: 'deviceToken is required',
      });
    }

    const result = await FCMNotificationService.unregisterToken(deviceToken);
    return success(res, result);
  } catch (error) {
    return handleError(res, error);
  }
});

/**
 * POST /api/fcm/send
 * Send notification to a single device
 * Body: { deviceToken, notification: { title, body }, data }
 */
router.post('/send', async (req, res) => {
  try {
    const { deviceToken, notification, data } = req.body;

    if (!deviceToken) {
      return res.status(400).json({
        success: false,
        error: 'deviceToken is required',
      });
    }

    if (!notification || !notification.title || !notification.body) {
      return res.status(400).json({
        success: false,
        error: 'notification.title and notification.body are required',
      });
    }

    const result = await FCMNotificationService.sendToDevice(
      deviceToken,
      notification,
      data || {}
    );

    return success(res, result);
  } catch (error) {
    return handleError(res, error);
  }
});

/**
 * POST /api/fcm/send-to-user
 * Send notification to all devices of a user
 * Body: { userId, notification: { title, body }, data }
 */
router.post('/send-to-user', async (req, res) => {
  try {
    const { userId, notification, data } = req.body;

    if (!userId) {
      return res.status(400).json({
        success: false,
        error: 'userId is required',
      });
    }

    if (!notification || !notification.title || !notification.body) {
      return res.status(400).json({
        success: false,
        error: 'notification.title and notification.body are required',
      });
    }

    const result = await FCMNotificationService.sendToUser(
      userId,
      notification,
      data || {}
    );

    return success(res, result);
  } catch (error) {
    return handleError(res, error);
  }
});

/**
 * POST /api/fcm/send-to-users
 * Send notification to multiple users
 * Body: { userIds: [], notification: { title, body }, data }
 */
router.post('/send-to-users', async (req, res) => {
  try {
    const { userIds, notification, data } = req.body;

    if (!userIds || !Array.isArray(userIds) || userIds.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'userIds array is required',
      });
    }

    if (!notification || !notification.title || !notification.body) {
      return res.status(400).json({
        success: false,
        error: 'notification.title and notification.body are required',
      });
    }

    const result = await FCMNotificationService.sendToUsers(
      userIds,
      notification,
      data || {}
    );

    return success(res, result);
  } catch (error) {
    return handleError(res, error);
  }
});

/**
 * POST /api/fcm/send-to-all
 * Send notification to all users (admin only)
 * Body: { notification: { title, body }, data }
 */
router.post('/send-to-all', async (req, res) => {
  try {
    const { notification, data } = req.body;

    if (!notification || !notification.title || !notification.body) {
      return res.status(400).json({
        success: false,
        error: 'notification.title and notification.body are required',
      });
    }

    const result = await FCMNotificationService.sendToAll(
      notification,
      data || {}
    );

    return success(res, result);
  } catch (error) {
    return handleError(res, error);
  }
});

/**
 * POST /api/fcm/send-to-registered
 * Send notification to registered users (tokens with userId)
 * Body: { notification: { title, body }, data }
 */
router.post('/send-to-registered', async (req, res) => {
  try {
    const { notification, data } = req.body;

    if (!notification || !notification.title || !notification.body) {
      return res.status(400).json({
        success: false,
        error: 'notification.title and notification.body are required',
      });
    }

    const result = await FCMNotificationService.sendToRegisteredUsers(
      notification,
      data || {}
    );

    return success(res, result);
  } catch (error) {
    return handleError(res, error);
  }
});

/**
 * POST /api/fcm/send-to-unregistered
 * Send notification to unregistered users (tokens without userId)
 * Body: { notification: { title, body }, data }
 */
router.post('/send-to-unregistered', async (req, res) => {
  try {
    const { notification, data } = req.body;

    if (!notification || !notification.title || !notification.body) {
      return res.status(400).json({
        success: false,
        error: 'notification.title and notification.body are required',
      });
    }

    const result = await FCMNotificationService.sendToUnregisteredUsers(
      notification,
      data || {}
    );

    return success(res, result);
  } catch (error) {
    return handleError(res, error);
  }
});

/**
 * GET /api/fcm/user/:userId/tokens
 * Get all registered tokens for a user
 */
router.get('/user/:userId/tokens', async (req, res) => {
  try {
    const { userId } = req.params;

    if (!userId) {
      return res.status(400).json({
        success: false,
        error: 'userId is required',
      });
    }

    const tokens = await FCMNotificationService.getUserTokens(userId);
    return success(res, { userId, tokens, count: tokens.length });
  } catch (error) {
    return handleError(res, error);
  }
});

/**
 * GET /api/fcm/statistics
 * Get token statistics (admin only)
 */
router.get('/statistics', async (req, res) => {
  try {
    const stats = await FCMNotificationService.getStatistics();
    return success(res, stats);
  } catch (error) {
    return handleError(res, error);
  }
});

module.exports = router;

