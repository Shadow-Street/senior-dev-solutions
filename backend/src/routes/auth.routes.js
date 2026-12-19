const express = require("express");
const AuthController = require("../controllers/AuthController");
const { authenticate } = require("../middleware/auth");
// Access & Security platform settings: sign-ups open/closed, per-account lockout.
const { registrationGate, loginLockout } = require("../middleware/accessPolicy");

const router = express.Router();

router.post("/login", loginLockout, AuthController.login);
router.post("/register", registrationGate, AuthController.register);
router.post("/google", AuthController.googleLogin);
router.post("/google/link", authenticate, AuthController.linkGoogle);
router.get("/me", authenticate, AuthController.me);
router.post("/send-mobile-otp", authenticate, AuthController.sendMobileOtp);
router.post("/verify-mobile-otp", authenticate, AuthController.verifyMobileOtp);
router.post("/dismiss-lifetime-popup", authenticate, AuthController.dismissLifetimePopup);

// Token lifecycle. /refresh is deliberately not behind `authenticate`: it is
// called precisely when the access token has expired.
// Email verification (registration OTP)
router.post("/verify-otp", AuthController.verifyOtp);
router.post("/resend-otp", AuthController.resendOtp);

// Password reset
router.post("/forgot-password", AuthController.forgotPassword);
router.post("/reset-password", AuthController.resetPassword);

router.post("/refresh", AuthController.refresh);
router.post("/logout", AuthController.logout);
router.post("/logout-all", authenticate, AuthController.logoutAll);

module.exports = router;
