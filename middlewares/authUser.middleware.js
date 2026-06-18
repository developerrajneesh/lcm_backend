const jwt = require("jsonwebtoken");
const User = require("../model/user.model");

/**
 * Requires Authorization: Bearer <JWT> from user login.
 */
function requireUser(req, res, next) {
  const h = req.headers.authorization;
  if (!h || !h.startsWith("Bearer ")) {
    return res.status(401).json({ success: false, error: "Unauthorized" });
  }
  const token = h.replace("Bearer ", "").trim();
  if (!token || token === "authenticated") {
    return res.status(401).json({
      success: false,
      error: "Please log in again to connect WhatsApp",
    });
  }
  try {
    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET || "your-secret-key"
    );
    req.userId = decoded.userId;
    next();
  } catch {
    return res.status(401).json({ success: false, error: "Invalid or expired token" });
  }
}

/**
 * Sets req.userId when a valid Bearer JWT is present; otherwise leaves it unset.
 * Use for routes that should work with stored server-side credentials OR legacy headers.
 */
function optionalUser(req, res, next) {
  req.userId = null;
  const h = req.headers.authorization;
  if (!h || !h.startsWith("Bearer ")) {
    return next();
  }
  const token = h.replace("Bearer ", "").trim();
  if (!token || token === "authenticated") {
    return next();
  }
  try {
    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET || "your-secret-key"
    );
    req.userId = decoded.userId;
  } catch {
    // invalid token — still allow request (e.g. header-only WhatsApp auth)
  }
  next();
}

async function requireAdmin(req, res, next) {
  const h = req.headers.authorization;
  if (!h || !h.startsWith("Bearer ")) {
    return res.status(401).json({ success: false, error: "Unauthorized" });
  }
  const token = h.replace("Bearer ", "").trim();
  if (!token || token === "authenticated") {
    return res.status(401).json({ success: false, error: "Unauthorized" });
  }
  try {
    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET || "your-secret-key"
    );
    const user = await User.findById(decoded.userId).select("role email");
    if (!user || user.role !== "admin") {
      return res.status(403).json({
        success: false,
        error: "Admin access required",
      });
    }
    req.adminUser = user;
    req.userId = decoded.userId;
    next();
  } catch {
    return res.status(401).json({ success: false, error: "Invalid or expired token" });
  }
}

module.exports = { requireUser, optionalUser, requireAdmin };
