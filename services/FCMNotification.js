const admin = require('firebase-admin');
const path = require('path');
const FCMToken = require('../model/fcmToken.model');

// Initialize Firebase Admin SDK
let initialized = false;

function initializeFirebase() {
  if (initialized) {
    return;
  }

  try {
    const serviceAccountPath = path.join(__dirname, '..', 'GoogleKey.json');
    const serviceAccount = require(serviceAccountPath);

    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount),
    });

    initialized = true;
    console.log('✅ Firebase Admin SDK initialized successfully');
  } catch (error) {
    console.error('❌ Error initializing Firebase Admin SDK:', error);
    throw error;
  }
}

class FCMNotificationService {
  constructor() {
    initializeFirebase();
  }

  /**
   * Register a device token for push notifications
   * @param {string} deviceToken - FCM device token (required)
   * @param {string} platform - Platform (ios, android, web)
   * @param {string} userId - User ID (optional - can be null)
   * @returns {Object} Registration result
   */
  async registerToken(deviceToken, platform = 'android', userId = null) {
    try {
      if (!deviceToken) {
        throw new Error('deviceToken is required');
      }

      // Check if token already exists
      let tokenDoc = await FCMToken.findOne({ deviceToken });

      if (tokenDoc) {
        // Token already exists - update if userId is provided and not already set
        if (userId && !tokenDoc.userId) {
          tokenDoc.userId = userId;
          tokenDoc.updatedAt = new Date();
          await tokenDoc.save();
        } else if (userId && tokenDoc.userId && tokenDoc.userId.toString() !== userId.toString()) {
          // If userId is different, update it (user logged in on different account)
          tokenDoc.userId = userId;
          tokenDoc.updatedAt = new Date();
          await tokenDoc.save();
        }
        // If token exists and userId is null, don't update (keep existing userId if any)
      } else {
        // Create new token (userId can be null)
        tokenDoc = new FCMToken({
          userId: userId || null,
          deviceToken,
          platform,
        });
        await tokenDoc.save();
      }

      return {
        success: true,
        message: 'Token registered successfully',
        data: tokenDoc,
      };
    } catch (error) {
      console.error('Error registering token:', error);
      throw error;
    }
  }

  /**
   * Check if a token exists in the database
   * @param {string} deviceToken - FCM device token
   * @returns {Object} Token info or null
   */
  async checkTokenExists(deviceToken) {
    try {
      if (!deviceToken) {
        return null;
      }

      const tokenDoc = await FCMToken.findOne({ deviceToken });
      return tokenDoc;
    } catch (error) {
      console.error('Error checking token:', error);
      return null;
    }
  }

  /**
   * Update userId for an existing token
   * @param {string} deviceToken - FCM device token
   * @param {string} userId - User ID to update
   * @returns {Object} Update result
   */
  async updateTokenUserId(deviceToken, userId) {
    try {
      if (!deviceToken) {
        throw new Error('deviceToken is required');
      }

      if (!userId) {
        throw new Error('userId is required');
      }

      // Find token
      const tokenDoc = await FCMToken.findOne({ deviceToken });

      if (!tokenDoc) {
        throw new Error('Token not found');
      }

      // Update userId if not already set or if different
      if (!tokenDoc.userId || tokenDoc.userId.toString() !== userId.toString()) {
        tokenDoc.userId = userId;
        tokenDoc.updatedAt = new Date();
        await tokenDoc.save();
      }

      return {
        success: true,
        message: 'Token userId updated successfully',
        data: tokenDoc,
      };
    } catch (error) {
      console.error('Error updating token userId:', error);
      throw error;
    }
  }

  /**
   * Unregister a device token
   * @param {string} deviceToken - FCM device token
   * @returns {Object} Unregistration result
   */
  async unregisterToken(deviceToken) {
    try {
      if (!deviceToken) {
        throw new Error('deviceToken is required');
      }

      await FCMToken.findOneAndDelete({ deviceToken });

      return {
        success: true,
        message: 'Token unregistered successfully',
      };
    } catch (error) {
      console.error('Error unregistering token:', error);
      throw error;
    }
  }

  /**
   * Send notification to a single device
   * @param {string} deviceToken - FCM device token
   * @param {Object} notification - Notification payload
   * @param {Object} data - Additional data payload
   * @returns {Object} Send result
   */
  async sendToDevice(deviceToken, notification, data = {}) {
    try {
      if (!deviceToken) {
        throw new Error('deviceToken is required');
      }

      if (!notification || !notification.title || !notification.body) {
        throw new Error('Notification title and body are required');
      }

      const message = {
        token: deviceToken,
        notification: {
          title: notification.title,
          body: notification.body,
        },
        data: {
          ...data,
          timestamp: new Date().toISOString(),
        },
        android: {
          priority: 'high',
          notification: {
            sound: 'default',
            channelId: data.channelId || 'default',
          },
        },
        apns: {
          payload: {
            aps: {
              sound: 'default',
              badge: 1,
            },
          },
        },
      };

      const response = await admin.messaging().send(message);
      
      return {
        success: true,
        message: 'Notification sent successfully',
        messageId: response,
      };
    } catch (error) {
      console.error('Error sending notification:', error);
      
      // Handle invalid token
      if (error.code === 'messaging/invalid-registration-token' || 
          error.code === 'messaging/registration-token-not-registered') {
        // Remove invalid token from database
        await this.unregisterToken(deviceToken);
        throw new Error('Invalid or unregistered device token');
      }
      
      throw error;
    }
  }

  /**
   * Send notification to multiple devices
   * @param {Array<string>} deviceTokens - Array of FCM device tokens
   * @param {Object} notification - Notification payload
   * @param {Object} data - Additional data payload
   * @returns {Object} Send result with success and failure counts
   */
  async sendToMultipleDevices(deviceTokens, notification, data = {}) {
    try {
      if (!deviceTokens || !Array.isArray(deviceTokens) || deviceTokens.length === 0) {
        throw new Error('deviceTokens array is required');
      }

      if (!notification || !notification.title || !notification.body) {
        throw new Error('Notification title and body are required');
      }

      const message = {
        notification: {
          title: notification.title,
          body: notification.body,
        },
        data: {
          ...data,
          timestamp: new Date().toISOString(),
        },
        android: {
          priority: 'high',
          notification: {
            sound: 'default',
            channelId: data.channelId || 'default',
          },
        },
        apns: {
          payload: {
            aps: {
              sound: 'default',
              badge: 1,
            },
          },
        },
      };

      const response = await admin.messaging().sendEachForMulticast({
        tokens: deviceTokens,
        ...message,
      });

      // Remove invalid tokens
      if (response.failureCount > 0) {
        response.responses.forEach((resp, idx) => {
          if (!resp.success) {
            const token = deviceTokens[idx];
            if (resp.error?.code === 'messaging/invalid-registration-token' ||
                resp.error?.code === 'messaging/registration-token-not-registered') {
              this.unregisterToken(token);
            }
          }
        });
      }

      return {
        success: true,
        message: 'Notifications sent',
        successCount: response.successCount,
        failureCount: response.failureCount,
        responses: response.responses.map((resp, idx) => ({
          token: deviceTokens[idx],
          success: resp.success,
          error: resp.error?.message || null,
        })),
      };
    } catch (error) {
      console.error('Error sending notifications:', error);
      throw error;
    }
  }

  /**
   * Send notification to a user (all their devices)
   * @param {string} userId - User ID
   * @param {Object} notification - Notification payload
   * @param {Object} data - Additional data payload
   * @returns {Object} Send result
   */
  async sendToUser(userId, notification, data = {}) {
    try {
      if (!userId) {
        throw new Error('userId is required');
      }

      // Find all tokens for this user (userId must not be null)
      const tokens = await FCMToken.find({ userId: { $ne: null }, userId }).select('deviceToken');
      const deviceTokens = tokens.map(t => t.deviceToken);
      
      if (deviceTokens.length === 0) {
        return {
          success: false,
          message: 'No device tokens found for user',
          successCount: 0,
          failureCount: 0,
        };
      }

      return await this.sendToMultipleDevices(deviceTokens, notification, data);
    } catch (error) {
      console.error('Error sending notification to user:', error);
      throw error;
    }
  }

  /**
   * Send notification to multiple users
   * @param {Array<string>} userIds - Array of user IDs
   * @param {Object} notification - Notification payload
   * @param {Object} data - Additional data payload
   * @returns {Object} Send result
   */
  async sendToUsers(userIds, notification, data = {}) {
    try {
      if (!userIds || !Array.isArray(userIds) || userIds.length === 0) {
        throw new Error('userIds array is required');
      }

      // Find tokens for these users (userId must not be null)
      const tokens = await FCMToken.find({ 
        userId: { $ne: null, $in: userIds } 
      }).select('deviceToken');
      const deviceTokens = tokens.map(t => t.deviceToken);
      
      if (deviceTokens.length === 0) {
        return {
          success: false,
          message: 'No device tokens found for users',
          successCount: 0,
          failureCount: 0,
        };
      }

      return await this.sendToMultipleDevices(deviceTokens, notification, data);
    } catch (error) {
      console.error('Error sending notification to users:', error);
      throw error;
    }
  }

  /**
   * Send notification to all users
   * @param {Object} notification - Notification payload
   * @param {Object} data - Additional data payload
   * @returns {Object} Send result
   */
  async sendToAll(notification, data = {}) {
    try {
      const tokens = await FCMToken.find({}).select('deviceToken');
      const deviceTokens = tokens.map(t => t.deviceToken);
      
      if (deviceTokens.length === 0) {
        return {
          success: false,
          message: 'No device tokens found',
          successCount: 0,
          failureCount: 0,
        };
      }

      return await this.sendToMultipleDevices(deviceTokens, notification, data);
    } catch (error) {
      console.error('Error sending notification to all:', error);
      throw error;
    }
  }

  /**
   * Send notification to registered users (tokens with userId)
   * @param {Object} notification - Notification payload
   * @param {Object} data - Additional data payload
   * @returns {Object} Send result
   */
  async sendToRegisteredUsers(notification, data = {}) {
    try {
      // Find tokens where userId is not null
      const tokens = await FCMToken.find({ userId: { $ne: null } }).select('deviceToken');
      const deviceTokens = tokens.map(t => t.deviceToken);
      
      if (deviceTokens.length === 0) {
        return {
          success: false,
          message: 'No registered user tokens found',
          successCount: 0,
          failureCount: 0,
        };
      }

      return await this.sendToMultipleDevices(deviceTokens, notification, data);
    } catch (error) {
      console.error('Error sending notification to registered users:', error);
      throw error;
    }
  }

  /**
   * Send notification to unregistered users (tokens without userId)
   * @param {Object} notification - Notification payload
   * @param {Object} data - Additional data payload
   * @returns {Object} Send result
   */
  async sendToUnregisteredUsers(notification, data = {}) {
    try {
      // Find tokens where userId is null
      const tokens = await FCMToken.find({ userId: null }).select('deviceToken');
      const deviceTokens = tokens.map(t => t.deviceToken);
      
      if (deviceTokens.length === 0) {
        return {
          success: false,
          message: 'No unregistered user tokens found',
          successCount: 0,
          failureCount: 0,
        };
      }

      return await this.sendToMultipleDevices(deviceTokens, notification, data);
    } catch (error) {
      console.error('Error sending notification to unregistered users:', error);
      throw error;
    }
  }

  /**
   * Send notification to a topic
   * @param {string} topic - Topic name
   * @param {Object} notification - Notification payload
   * @param {Object} data - Additional data payload
   * @returns {Object} Send result
   */
  async sendToTopic(topic, notification, data = {}) {
    try {
      if (!topic) {
        throw new Error('topic is required');
      }

      if (!notification || !notification.title || !notification.body) {
        throw new Error('Notification title and body are required');
      }

      const message = {
        topic: topic,
        notification: {
          title: notification.title,
          body: notification.body,
        },
        data: {
          ...data,
          timestamp: new Date().toISOString(),
        },
        android: {
          priority: 'high',
          notification: {
            sound: 'default',
            channelId: data.channelId || 'default',
          },
        },
        apns: {
          payload: {
            aps: {
              sound: 'default',
              badge: 1,
            },
          },
        },
      };

      const response = await admin.messaging().send(message);

      return {
        success: true,
        message: 'Notification sent to topic successfully',
        messageId: response,
      };
    } catch (error) {
      console.error('Error sending notification to topic:', error);
      throw error;
    }
  }

  /**
   * Get all registered tokens for a user
   * @param {string} userId - User ID
   * @returns {Array} Array of device tokens
   */
  async getUserTokens(userId) {
    if (!userId) {
      throw new Error('userId is required');
    }

    const tokens = await FCMToken.find({ userId }).select('deviceToken platform createdAt');
    return tokens;
  }

  /**
   * Get all registered tokens (for admin purposes)
   * @returns {Array} Array of all tokens
   */
  async getAllTokens() {
    const tokens = await FCMToken.find({}).select('userId deviceToken platform createdAt');
    return tokens;
  }

  /**
   * Get token statistics
   * @returns {Object} Statistics
   */
  async getStatistics() {
    try {
      const totalTokens = await FCMToken.countDocuments({});
      const androidTokens = await FCMToken.countDocuments({ platform: 'android' });
      const iosTokens = await FCMToken.countDocuments({ platform: 'ios' });
      const webTokens = await FCMToken.countDocuments({ platform: 'web' });
      // Count unique users (excluding null userIds)
      const uniqueUsers = await FCMToken.distinct('userId').then(users => 
        users.filter(u => u !== null).length
      );
      // Count registered users (tokens with userId)
      const registeredTokens = await FCMToken.countDocuments({ userId: { $ne: null } });
      // Count unregistered users (tokens without userId)
      const unregisteredTokens = await FCMToken.countDocuments({ userId: null });

      return {
        totalTokens,
        androidTokens,
        iosTokens,
        webTokens,
        uniqueUsers,
        registeredTokens,
        unregisteredTokens,
      };
    } catch (error) {
      console.error('Error getting statistics:', error);
      throw error;
    }
  }
}

module.exports = new FCMNotificationService();

