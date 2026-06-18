// Facebook OAuth callback handler
exports.handleFacebookCallback = (req, res) => {
  // Frontend URL from environment variable or default
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
  
  try {
    // Facebook OAuth returns token in URL fragment (#access_token=...)
    // But since fragments aren't sent to server, we need to handle it differently
    // For mobile apps, we'll use a redirect approach
    
    // Get access token from query params or hash (if available)
    const accessToken = req.query.access_token || req.body.access_token;
    const error = req.query.error || req.body.error;
    const errorDescription = req.query.error_description || req.body.error_description;
    
    if (error) {
      // OAuth error occurred - redirect to frontend with error params
      const errorUrl = `${frontendUrl}/facebook-callback?error=${encodeURIComponent(error)}&error_description=${encodeURIComponent(errorDescription || '')}`;
      return res.redirect(errorUrl);
    }
    
    if (accessToken) {
      // Success - redirect to frontend with token in hash
      const frontendCallbackUrl = `${frontendUrl}/facebook-callback#access_token=${encodeURIComponent(accessToken)}`;
      return res.redirect(frontendCallbackUrl);
    }
    
    // If no token in query, render a page that extracts from hash and redirects to frontend
    // This handles the case where Facebook redirects with hash fragment
    res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>Redirecting...</title>
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
      </head>
      <body>
        <script>
          // Redirect to frontend React app callback page
          // The frontend will extract the token from hash and redirect to mobile app
          const frontendUrl = '${frontendUrl}';
          window.location.href = frontendUrl + '/facebook-callback' + window.location.hash + window.location.search;
        </script>
        <p>Redirecting...</p>
      </body>
      </html>
    `);
  } catch (err) {
    console.error("Facebook OAuth callback error:", err);
    // frontendUrl is available from outer scope
    const errorUrl = `${frontendUrl}/facebook-callback?error=server_error&error_description=${encodeURIComponent(err.message)}`;
    res.redirect(errorUrl);
  }
};

