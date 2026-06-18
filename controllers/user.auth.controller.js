const nodemailer = require("nodemailer");
const mongoose = require("mongoose");
const User = require("../model/user.model");
const Wallet = require("../model/wallet.model");
const crypto = require("crypto");
const uploadToS3 = require("../services/s3.service");
const { v4: uuidv4 } = require("uuid");

// Helper function to decode base64 to buffer
const decodeBase64 = (dataUrl) => {
  const matches = dataUrl.match(/^data:(.+);base64,(.+)$/);
  if (!matches) throw new Error("Invalid base64 image");
  return {
    mimeType: matches[1],
    buffer: Buffer.from(matches[2], "base64"),
  };
};

// Configure nodemailer (Gmail)
// Uses env keys:
// - NODEMAILER_EMAIL
// - NODEMAILER_PASSWORD (Gmail App Password recommended)
const EMAIL_USER = process.env.NODEMAILER_EMAIL || process.env.EMAIL_USER;
const EMAIL_PASS =
  process.env.NODEMAILER_PASSWORD ||
  process.env.EMAIL_PASSWORD ||
  process.env.EMAIL_PASS;

const transporter = nodemailer.createTransport({
  service: "Gmail",
  auth: EMAIL_USER && EMAIL_PASS ? { user: EMAIL_USER, pass: EMAIL_PASS } : undefined,
});

const assertEmailConfigured = () => {
  if (!EMAIL_USER || !EMAIL_PASS) {
    const err = new Error(
      "Email service not configured. Please set NODEMAILER_EMAIL and NODEMAILER_PASSWORD in backend .env",
    );
    err.code = "EMAIL_NOT_CONFIGURED";
    throw err;
  }
};

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Build possible stored phone formats for lookup (10-digit IN, +91, etc.). */
function phoneLookupCandidates(raw) {
  const cleaned = String(raw || "").replace(/\s/g, "");
  const digits = cleaned.replace(/\D/g, "");
  const set = new Set();
  if (cleaned) set.add(cleaned);
  if (digits) set.add(digits);
  if (digits.length === 10) {
    set.add(digits);
    set.add(`+91${digits}`);
    set.add(`91${digits}`);
  }
  if (digits.length === 12 && digits.startsWith("91")) {
    set.add(`+${digits}`);
    set.add(digits);
    set.add(digits.slice(2));
  }
  if (digits.length === 11 && digits.startsWith("0")) {
    const ten = digits.slice(1);
    set.add(ten);
    set.add(`+91${ten}`);
  }
  return [...set].filter(Boolean);
}

async function findUserByLoginIdentifier(identifier) {
  const trimmed = String(identifier || "").trim();
  if (!trimmed) return null;
  if (EMAIL_REGEX.test(trimmed)) {
    return User.findOne({ email: trimmed.toLowerCase() });
  }
  const candidates = phoneLookupCandidates(trimmed);
  if (!candidates.length) return null;
  return User.findOne({ phoneNumber: { $in: candidates } });
}

// Register new user
exports.registerUser = async (req, res) => {
  try {
    const { email, password, name, phoneNumber, profileImage, referralCode, signupSource } = req.body;

    // Validate required fields
    if (!phoneNumber || !phoneNumber.trim()) {
      return res.status(400).json({ message: "Phone number is required" });
    }
    
    if (!profileImage) {
      return res.status(400).json({ message: "Profile image is required" });
    }

    // Check if user already exists
    let user = await User.findOne({ email });
    if (user) {
      return res.status(400).json({ message: "User already exists" });
    }

    // Check if phone number already exists
    const phoneUser = await User.findOne({ phoneNumber: phoneNumber.trim() });
    if (phoneUser) {
      return res.status(400).json({ message: "Phone number already registered" });
    }

    // Handle referral code if provided
    let referredBy = null;
    if (referralCode) {
      const referrer = await User.findOne({ referralCode: referralCode.toUpperCase() });
      if (referrer) {
        referredBy = referrer._id;
      } else {
        return res.status(400).json({ message: "Invalid referral code" });
      }
    }

    // Handle profile image upload to S3 if provided
    let profileImageUrl = null;
    if (profileImage && profileImage.startsWith("data:")) {
      try {
        const { mimeType, buffer } = decodeBase64(profileImage);
        const fileName = `profile-${uuidv4()}.${mimeType.split("/")[1] || "png"}`;
        const uploaded = await uploadToS3(buffer, fileName, mimeType);
        profileImageUrl = uploaded.url;
      } catch (err) {
        console.error("Error uploading profile image:", err);
        return res.status(400).json({ message: "Failed to upload profile image" });
      }
    } else if (profileImage) {
      // If it's already a URL, use it directly
      profileImageUrl = profileImage;
    }

    // Create new user (verified by default - no OTP needed)
    user = new User({
      email,
      password,
      name,
      phoneNumber: phoneNumber.trim(),
      profileImage: profileImageUrl,
      role: "user", // Always set role as "user" on signup
      isVerified: true, // Auto-verify users
      referredBy: referredBy,
      signupSource: signupSource === "app" ? "app" : "web", // Track signup source, default to "web"
    });

    // Generate referral code for new user
    await user.generateReferralCode();
    
    // Track if user has made first payment (for referral rewards)
    user.hasMadeFirstPayment = false;
    
    await user.save();

    // Note: Referral bonus (₹101) will be credited when the referred user makes their first payment
    // This is handled in the payment verification process
    if (referredBy) {
      console.log(`User ${user._id} registered with referral code from ${referredBy}. Bonus will be credited on first payment.`);
    }

    // Generate JWT token
    const jwt = require("jsonwebtoken");
    const token = jwt.sign(
      { userId: user._id, email: user.email, role: user.role },
      process.env.JWT_SECRET || "your-secret-key",
      { expiresIn: "30d" }
    );

    res.status(201).json({
      success: true,
      message: "User registered successfully.",
      token: token,
      userId: user._id,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phoneNumber: user.phoneNumber,
        profileImage: user.profileImage,
        role: user.role || "user",
        isVerified: user.isVerified,
        referralCode: user.referralCode,
      },
    });
  } catch (error) {
    console.error("Registration error:", error);
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

// Verify OTP
exports.verifyOTP = async (req, res) => {
  try {
    const { userId, otp } = req.body;

    // Find user
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    // Verify OTP
    if (!user.verifyOTP(otp)) {
      return res.status(400).json({ message: "Invalid or expired OTP" });
    }

    // Mark user as verified and clear OTP
    user.isVerified = true;
    user.otp = { code: null, expiresAt: null, type: null };
    await user.save();

    res.status(200).json({ message: "Email verified successfully" });
  } catch (error) {
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

// Resend OTP
exports.resendOTP = async (req, res) => {
  try {
    const { userId } = req.body;

    // Find user
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    if (user.isVerified) {
      return res.status(400).json({ message: "User already verified" });
    }

    // Generate new OTP
    const otp = user.generateOTP("registration");
    await user.save();

    // Send OTP email
    assertEmailConfigured();
    const mailOptions = {
      from: EMAIL_USER,
      to: user.email,
      subject: "Registration OTP",
      text: `Your new OTP for registration is: ${otp}. It expires in 10 minutes.`,
    };

    await transporter.sendMail(mailOptions);

    res.status(200).json({ message: "New OTP sent to email" });
  } catch (error) {
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

// Request password reset
exports.requestPasswordReset = async (req, res) => {
  try {
    const { email } = req.body;
    const normalizedEmail = String(email || "").trim().toLowerCase();

    if (!normalizedEmail) {
      return res.status(400).json({ message: "Email is required" });
    }

    // Find user
    const user = await User.findOne({ email: normalizedEmail });
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    // Generate OTP
    const otp = user.generateOTP("forgotPassword");
    await user.save();

    // Send OTP email
    assertEmailConfigured();
    const mailOptions = {
      from: EMAIL_USER,
      to: user.email,
      subject: "Password Reset OTP",
      text: `Your OTP for password reset is: ${otp}. It expires in 10 minutes.`,
    };

    await transporter.sendMail(mailOptions);

    res.status(200).json({
      message: "Password reset OTP sent to email",
      userId: user._id,
    });
  } catch (error) {
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

// Verify password reset OTP
exports.verifyPasswordResetOTP = async (req, res) => {
  try {
    const { userId, otp } = req.body;

    // Find user
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    // Verify OTP
    if (!user.verifyOTP(otp)) {
      return res.status(400).json({ message: "Invalid or expired OTP" });
    }

    // Generate reset token
    const resetToken = user.generateResetPasswordToken();
    await user.save();

    res.status(200).json({
      message: "OTP verified successfully",
      resetToken,
    });
  } catch (error) {
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

// Reset password
exports.resetPassword = async (req, res) => {
  try {
    const { resetToken, newPassword } = req.body;

    // Find user by reset token
    const hashedToken = crypto
      .createHash("sha256")
      .update(resetToken)
      .digest("hex");

    const user = await User.findOne({
      resetPasswordToken: hashedToken,
      resetPasswordExpires: { $gt: Date.now() },
    });

    if (!user) {
      return res
        .status(400)
        .json({ message: "Invalid or expired reset token" });
    }

    // Update password and clear reset token/OTP
    user.password = newPassword;
    user.resetPasswordToken = null;
    user.resetPasswordExpires = null;
    user.otp = { code: null, expiresAt: null, type: null };
    await user.save();

    res.status(200).json({ message: "Password reset successfully" });
  } catch (error) {
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

// Resend password reset OTP
exports.resendPasswordResetOTP = async (req, res) => {
  try {
    const { userId } = req.body;

    // Find user
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    // Generate new OTP
    const otp = user.generateOTP("forgotPassword");
    await user.save();

    // Send OTP email
    assertEmailConfigured();
    const mailOptions = {
      from: EMAIL_USER,
      to: user.email,
      subject: "Password Reset OTP",
      text: `Your new OTP for password reset is: ${otp}. It expires in 10 minutes.`,
    };

    await transporter.sendMail(mailOptions);

    res.status(200).json({ message: "New password reset OTP sent to email" });
  } catch (error) {
    if (error?.code === "EMAIL_NOT_CONFIGURED") {
      return res.status(500).json({ message: error.message });
    }
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

// Login user
exports.loginUser = async (req, res) => {
  try {
    const { password, deviceToken, platform } = req.body;
    const loginId = String(
      req.body.login ?? req.body.email ?? req.body.phoneNumber ?? req.body.phone ?? "",
    ).trim();

    // Validate input
    if (!loginId || !password) {
      return res.status(400).json({
        message: "Email or phone number and password are required",
      });
    }

    // Find user by email or phone
    const user = await findUserByLoginIdentifier(loginId);
    if (!user) {
      return res.status(401).json({
        message: "Invalid email, phone number, or password",
      });
    }

    // Verification not required - users are auto-verified on registration

    // Check if user is suspended
    if (user.isSuspended) {
      return res.status(403).json({ 
        message: "Your account has been suspended. Please contact support." 
      });
    }

    // Verify password
    const isPasswordValid = await user.comparePassword(password);
    if (!isPasswordValid) {
      return res.status(401).json({
        message: "Invalid email, phone number, or password",
      });
    }

    // Check and assign referral code if user doesn't have one
    if (!user.referralCode) {
      await user.generateReferralCode();
      await user.save();
    }

    // Update FCM token with userId if deviceToken is provided
    if (deviceToken) {
      try {
        const FCMNotificationService = require("../services/FCMNotification");
        await FCMNotificationService.updateTokenUserId(
          deviceToken,
          user._id.toString()
        );
        console.log(`✅ FCM token updated for user ${user._id}`);
      } catch (fcmError) {
        // If token doesn't exist, try to register it
        console.log(`⚠️ FCM token not found, attempting to register...`);
        try {
          const FCMNotificationService = require("../services/FCMNotification");
          await FCMNotificationService.registerToken(
            deviceToken,
            platform || 'android',
            user._id.toString()
          );
          console.log(`✅ FCM token registered for user ${user._id}`);
        } catch (registerError) {
          console.error(`❌ Error updating/registering FCM token:`, registerError);
          // Don't fail login if FCM update fails
        }
      }
    }

    // Generate JWT token
    const jwt = require("jsonwebtoken");
    const token = jwt.sign(
      { userId: user._id, email: user.email, role: user.role },
      process.env.JWT_SECRET || "your-secret-key",
      { expiresIn: "30d" }
    );

    res.status(200).json({
      success: true,
      message: "Login successful",
      token: token,
      userId: user._id,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phoneNumber: user.phoneNumber,
        profileImage: user.profileImage,
        role: user.role || "user", // Include role in response
        isSuspended: user.isSuspended || false,
        isVerified: user.isVerified,
        referralCode: user.referralCode,
      },
    });
  } catch (error) {
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

// Get user by ID
exports.getUserById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid user ID" });
    }

    const user = await User.findById(id).select("-password -otp -resetPasswordToken -resetPasswordExpires");
    
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    res.status(200).json({
      success: true,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phoneNumber: user.phoneNumber,
        profileImage: user.profileImage,
        role: user.role || "user",
        isSuspended: user.isSuspended || false,
        suspendedAt: user.suspendedAt,
        isVerified: user.isVerified,
        referralCode: user.referralCode,
        createdAt: user.createdAt,
      },
    });
  } catch (error) {
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

// Update user profile
exports.updateUserProfile = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, email, phoneNumber, profileImage } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid user ID" });
    }

    const user = await User.findById(id);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    // Check if email is being changed and if it's already taken
    if (email && email.toLowerCase().trim() !== user.email) {
      const emailExists = await User.findOne({ email: email.toLowerCase().trim() });
      if (emailExists) {
        return res.status(400).json({ message: "Email already in use" });
      }
      user.email = email.toLowerCase().trim();
    }

    // Check if phone number is being changed and if it's already taken
    if (phoneNumber && phoneNumber !== user.phoneNumber) {
      const phoneExists = await User.findOne({ phoneNumber });
      if (phoneExists) {
        return res.status(400).json({ message: "Phone number already in use" });
      }
      user.phoneNumber = phoneNumber;
    }

    // Update name
    if (name) {
      user.name = name.trim();
    }

    // Handle profile image upload to S3 if provided
    if (profileImage && profileImage.startsWith("data:")) {
      try {
        const { mimeType, buffer } = decodeBase64(profileImage);
        const fileName = `profile-${uuidv4()}.${mimeType.split("/")[1] || "png"}`;
        const uploaded = await uploadToS3(buffer, fileName, mimeType);
        user.profileImage = uploaded.url;
      } catch (err) {
        console.error("Error uploading profile image:", err);
        return res.status(400).json({ message: "Failed to upload profile image" });
      }
    } else if (profileImage === null || profileImage === "") {
      // Allow removing profile image
      user.profileImage = null;
    } else if (profileImage && !profileImage.startsWith("data:")) {
      // If it's already a URL, use it directly
      user.profileImage = profileImage;
    }

    await user.save();

    res.status(200).json({
      message: "Profile updated successfully",
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phoneNumber: user.phoneNumber,
        profileImage: user.profileImage,
        role: user.role || "user",
        isVerified: user.isVerified,
        referralCode: user.referralCode,
      },
    });
  } catch (error) {
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

// Get all users (Admin only)
exports.getAllUsers = async (req, res) => {
  try {
    const users = await User.find({})
      .select("-password -otp -resetPasswordToken -resetPasswordExpires")
      .sort({ createdAt: -1 })
      .lean();

    const usersData = users.map((user) => ({
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      phoneNumber: user.phoneNumber,
      profileImage: user.profileImage,
      role: user.role || "user",
      isSuspended: user.isSuspended || false,
      suspendedAt: user.suspendedAt,
      isVerified: user.isVerified,
      referralCode: user.referralCode,
      createdAt: user.createdAt,
    }));

    res.status(200).json({
      success: true,
      count: usersData.length,
      data: usersData,
    });
  } catch (error) {
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

// Change password
exports.changePassword = async (req, res) => {
  try {
    const { id } = req.params;
    const { currentPassword, newPassword } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid user ID" });
    }

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ message: "Current password and new password are required" });
    }

    if (newPassword.length < 8) {
      return res.status(400).json({ message: "New password must be at least 8 characters long" });
    }

    const user = await User.findById(id);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    // Verify current password
    const isPasswordValid = await user.comparePassword(currentPassword);
    if (!isPasswordValid) {
      return res.status(401).json({ message: "Current password is incorrect" });
    }

    // Update password (will be hashed by pre-save hook)
    user.password = newPassword;
    await user.save();

    res.status(200).json({ message: "Password updated successfully" });
  } catch (error) {
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

// Delete user (Admin only)
exports.deleteUser = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid user ID" });
    }

    const user = await User.findById(id);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    // Prevent deleting yourself
    // You can add this check if needed: if (user._id.toString() === req.user.id) { ... }

    await User.findByIdAndDelete(id);

    res.status(200).json({ 
      success: true,
      message: "User deleted successfully" 
    });
  } catch (error) {
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

// Suspend/Unsuspend user (Admin only)
exports.toggleUserSuspension = async (req, res) => {
  try {
    const { id } = req.params;
    const { suspend } = req.body; // true to suspend, false to unsuspend

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: "Invalid user ID" });
    }

    const user = await User.findById(id);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    user.isSuspended = suspend === true || suspend === "true";
    user.suspendedAt = user.isSuspended ? new Date() : null;
    await user.save();

    res.status(200).json({
      success: true,
      message: user.isSuspended ? "User suspended successfully" : "User unsuspended successfully",
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phoneNumber: user.phoneNumber,
        profileImage: user.profileImage,
        role: user.role || "user",
        isSuspended: user.isSuspended,
        suspendedAt: user.suspendedAt,
        isVerified: user.isVerified,
      },
    });
  } catch (error) {
    res.status(500).json({ message: "Server error", error: error.message });
  }
};

// Get referrals for a user
exports.getUserReferrals = async (req, res) => {
  try {
    const { userId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({
        success: false,
        error: "Invalid user ID",
      });
    }

    const referrals = await User.find({ referredBy: userId })
      .select("name email profileImage createdAt hasMadeFirstPayment")
      .sort({ createdAt: -1 });

    // Map referrals to include payment status
    const referralsWithStatus = referrals.map(referral => ({
      _id: referral._id,
      name: referral.name,
      email: referral.email,
      profileImage: referral.profileImage,
      createdAt: referral.createdAt,
      paymentStatus: referral.hasMadeFirstPayment ? "success" : "pending",
      rewardEarned: referral.hasMadeFirstPayment ? 101 : 0,
    }));

    res.json({
      success: true,
      data: referralsWithStatus,
    });
  } catch (error) {
    console.error("Error fetching referrals:", error);
    res.status(500).json({
      success: false,
      error: error.message || "Failed to fetch referrals",
    });
  }
};

// Check and assign referral code for a user
exports.checkAndAssignReferralCode = async (req, res) => {
  try {
    const { id } = req.params;
    console.log("checkAndAssignReferralCode called with id:", id);

    if (!mongoose.Types.ObjectId.isValid(id)) {
      console.log("Invalid user ID:", id);
      return res.status(400).json({ 
        success: false,
        message: "Invalid user ID" 
      });
    }

    const user = await User.findById(id);
    if (!user) {
      console.log("User not found with id:", id);
      return res.status(404).json({ 
        success: false,
        message: "User not found" 
      });
    }

    console.log("User found, current referralCode:", user.referralCode);

    // If user doesn't have a referral code, generate one
    if (!user.referralCode || user.referralCode.trim() === "") {
      console.log("Generating new referral code for user:", id);
      await user.generateReferralCode();
      await user.save();
      console.log("Referral code generated:", user.referralCode);
    } else {
      console.log("User already has referral code:", user.referralCode);
    }

    res.status(200).json({
      success: true,
      message: user.referralCode ? "Referral code retrieved successfully" : "Referral code assigned successfully",
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phoneNumber: user.phoneNumber,
        profileImage: user.profileImage,
        role: user.role || "user",
        isSuspended: user.isSuspended || false,
        suspendedAt: user.suspendedAt,
        isVerified: user.isVerified,
        referralCode: user.referralCode,
        createdAt: user.createdAt,
      },
    });
  } catch (error) {
    console.error("Error assigning referral code:", error);
    res.status(500).json({ 
      success: false,
      message: "Server error", 
      error: error.message 
    });
  }
};
