// Middleware to capture raw body for Razorpay webhook signature verification
// This should be used BEFORE body-parser middleware
const rawBodyMiddleware = (req, res, next) => {
  const isWebhook = req.path === "/api/v1/subscription/webhook" || 
                    req.originalUrl === "/api/v1/subscription/webhook" ||
                    req.originalUrl.includes("/subscription/webhook") ||
                    req.originalUrl.includes("/webhooks/whatsapp");
  
  if (isWebhook) {
    let data = "";
    req.setEncoding("utf8");
    
    req.on("data", (chunk) => {
      data += chunk;
    });
    
    req.on("end", () => {
      req.rawBody = data;
      const trimmed = String(data || "").trim();
      if (!trimmed) {
        req.body = {};
      } else {
        try {
          req.body = JSON.parse(trimmed);
        } catch (e) {
          console.error("Error parsing webhook body:", e);
          req.body = {};
        }
      }
      next();
    });
    
    // Prevent body parsers from processing this request
    return;
  } else {
    next();
  }
};

module.exports = rawBodyMiddleware;

