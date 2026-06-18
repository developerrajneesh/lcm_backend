const { exchangeForLongLivedToken } = require('../utils/tokenExchange');

/**
 * Exchange short-lived Facebook token for long-lived token
 * POST /api/exchange-token
 * Body: { token: string }
 */
exports.exchangeToken = async (req, res) => {
  try {
    const { token } = req.body;

    if (!token || typeof token !== 'string' || token.trim() === '') {
      return res.status(400).json({
        success: false,
        error: 'Token is required'
      });
    }

    const longLivedToken = await exchangeForLongLivedToken(token.trim());

    return res.status(200).json({
      success: true,
      access_token: longLivedToken.access_token,
      token_type: longLivedToken.token_type,
      expires_in: longLivedToken.expires_in
    });
  } catch (error) {
    console.error('Token exchange error:', error);
    return res.status(500).json({
      success: false,
      error: error.message || 'Failed to exchange token'
    });
  }
};

