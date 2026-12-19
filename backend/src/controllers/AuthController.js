const jwt = require("jsonwebtoken");
const AuthService = require("../services/AuthService");
const { validateRequiredFields } = require("../utils/validation");
const { User } = require("../models");
const bcrypt = require("bcryptjs");
const VerificationService = require("../services/VerificationService");
const EmailService = require("../services/EmailService");
const { BLOCK_CODES, blockBody } = require("../utils/accountStatus");

class AuthController {
  static async login(req, res) {
    try {
      const { email, password, role, recaptchaToken } = req.body;
      // Not logged: req.body carries the plaintext password.

      const requiredFields = [
        "email",
        "password",
        // "role",
        // "recaptchaToken",
      ];

      const errorMessage = validateRequiredFields(requiredFields, req.body);
      if (errorMessage) {
        return res.status(400).json({ message: errorMessage });
      }

      // If you have recaptcha verification, place it here:
      // await AuthController.validateRecaptcha(recaptchaToken);

      const { accessToken, refreshToken, user } = await AuthService.login(
        email,
        password,
        { userAgent: req.get("user-agent"), ip: req.ip }
      );

      AuthController.setAuthCookies(res, accessToken, refreshToken);

      req.session.user = { email, accessToken };
      // Not logged: this printed both tokens in clear text.

      return res
        .status(200)
        .json({ message: "Login successful", accessToken, refreshToken, user });
    } catch (error) {
      // An unverified account is not a credentials failure: the client needs
      // to know to show the code step rather than "wrong password".
      if (error.code === "EMAIL_NOT_VERIFIED") {
        return res.status(403).json({
          error: error.message,
          requiresVerification: true,
          email: error.email,
        });
      }
      // Right password, but the account is deactivated, suspended or blocked.
      if (BLOCK_CODES.includes(error.code)) {
        return res.status(403).json(blockBody(error));
      }
      console.error("Login error:", error);
      return res.status(400).json({ error: error.message });
    }
  }

  static async register(req, res) {
    try {
      // `role` is deliberately not read from the body: a client-chosen role at
      // sign-up was trusted by role checks that fall back from app_role to role.
      const { email, password, name, country_code, mobile_number } = req.body;
      const requiredFields = ["email", "password", "name"];
      const errorMessage = validateRequiredFields(requiredFields, req.body);
      if (errorMessage) {
        return res.status(400).json({ message: errorMessage });
      }

      const { user } = await AuthService.register(email, password, name, 'user', {
        country_code,
        mobile_number,
      });

      /**
       * No session is issued here any more.
       *
       * Registration now has a second step: the address has to be confirmed
       * with an emailed code before the account can be used. Returning tokens
       * at this point would make that step optional, since the client would
       * already be signed in. The response says what the client must do next
       * rather than handing it a session.
       */
      await VerificationService.sendRegistrationOtp(user);

      return res.status(201).json({
        message: "Check your email for the verification code.",
        requiresVerification: true,
        email: user.email,
      });
    } catch (error) {
      console.error("Registration error:", error);
      return res.status(400).json({ error: error.message });
    }
  }

  static async googleLogin(req, res) {
    // The body carries a Google ID token (GIS `credential`). Any `role` sent
    // by the client is ignored: like register, new Google accounts are users.
    const { token } = req.body || {};
    if (typeof token !== 'string' || !token || token.length > 4096) {
      return res.status(400).json({ error: 'A Google sign-in token is required.' });
    }
    try {
      const { accessToken, refreshToken, user } = await AuthService.googleLogin(token, 'user', {
        userAgent: req.get('user-agent'),
        ip: req.ip,
      });
      AuthController.setAuthCookies(res, accessToken, refreshToken);
      req.session.user = { email: user.email, accessToken };
      return res.status(200).json({ message: 'Google login successful', accessToken, refreshToken, user });
    } catch (error) {
      const status = {
        GOOGLE_NOT_CONFIGURED: 503,
        GOOGLE_TOKEN_INVALID: 401,
        GOOGLE_EMAIL_UNVERIFIED: 403,
        GOOGLE_ACCOUNT_MISMATCH: 409,
        GOOGLE_LINK_NOT_ALLOWED: 409,
        REGISTRATION_CLOSED: 403,
      }[error.code];
      if (BLOCK_CODES.includes(error.code)) return res.status(403).json(blockBody(error));
      if (status) return res.status(status).json({ error: error.message, code: error.code });
      // Library and database messages stay in the log, never in the response.
      console.error('Google login error:', error);
      return res.status(500).json({ error: 'Google sign-in failed. Please try again.' });
    }
  }


static async me(req, res) {
  try {
    // req.user is set by auth middleware (JWT)
    if (!req.user || !req.user.id) {
      return res.status(401).json({ error: "Not authenticated" });
    }

    const user = await User.findOne({
      where: { id: req.user.id },
      attributes: [
        "id",
        "name",
        // The UI reads display_name everywhere; omitting it here meant the
        // session user arrived without the field the whole app renders.
        "display_name",
        "email",
        "country_code",
        "mobile_number",
        "mobile_verified",
        "role",
        "app_role",
        "status",
        "is_premium",
        "lifetime_popup_dismissed",
        "verify_step",
        "profile_image_url",
        "google_id",
        "created_at"
      ]
    });

    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    // Optional security checks
    if (user.status === "banned") {
      return res.status(403).json({ error: "Account is banned" });
    }

    if (user.status === "inactive") {
      return res.status(403).json({ error: "Account is inactive" });
    }

    return res.json(user);
  } catch (error) {
    console.error("ME API ERROR:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
}



  /**
   * Exchanges a refresh token for a new pair.
   *
   * The token is read from the httpOnly cookie first and the body second, so a
   * cookie-based client never has to put it in JavaScript's reach, while the
   * SPA (which keeps tokens in localStorage) can still refresh.
   *
   * Always 401 on failure, with the cookies cleared, so a client that has been
   * revoked stops retrying and falls back to the login screen.
   */
  static async refresh(req, res) {
    try {
      const rawToken = req.cookies?.refreshToken || req.body?.refreshToken;
      if (!rawToken) {
        // Nothing to refresh with: drop a stale access cookie so it stops being sent.
        res.clearCookie("accessToken");
        return res.status(401).json({ error: "Refresh token required" });
      }

      const { accessToken, refreshToken, user } =
        await AuthService.rotateRefreshToken(rawToken, {
          userAgent: req.get("user-agent"),
          ip: req.ip,
        });

      AuthController.setAuthCookies(res, accessToken, refreshToken);
      return res.status(200).json({ accessToken, refreshToken, user });
    } catch (error) {
      // Reuse detection is worth recording; the token value itself is not.
      console.warn("Refresh failed:", error.message);
      res.clearCookie("accessToken");
      res.clearCookie("refreshToken");
      if (BLOCK_CODES.includes(error.code)) return res.status(403).json(blockBody(error));
      return res.status(401).json({ error: error.message });
    }
  }

  /** Ends this session by revoking its refresh token server-side. */
  static async logout(req, res) {
    try {
      const rawToken = req.cookies?.refreshToken || req.body?.refreshToken;
      await AuthService.revokeRefreshToken(rawToken);
      if (req.session) req.session.destroy(() => {});
      res.clearCookie("accessToken");
      res.clearCookie("refreshToken");
      return res.status(200).json({ message: "Logged out" });
    } catch (error) {
      console.error("Logout error:", error);
      return res.status(200).json({ message: "Logged out" });
    }
  }

  /** Signs the user out of every device. */
  static async logoutAll(req, res) {
    try {
      await AuthService.revokeAllForUser(req.user.id);
      res.clearCookie("accessToken");
      res.clearCookie("refreshToken");
      return res.status(200).json({ message: "All sessions revoked" });
    } catch (error) {
      console.error("Logout-all error:", error);
      return res.status(500).json({ error: "Could not revoke sessions" });
    }
  }

  static async sendMobileOtp(req, res) {
    try {
      const { validateMobileInput, isMobileTaken } = require("../utils/mobileValidation");
      const check = validateMobileInput(req.body?.country_code, req.body?.mobile_number);
      if (!check.ok) return res.status(400).json({ error: check.error });

      if (await isMobileTaken(User, check.country_code, check.mobile_number, req.user.id)) {
        return res.status(409).json({ error: "This mobile number is already registered with another account" });
      }

      const user = await User.findByPk(req.user.id);
      if (!user) return res.status(404).json({ error: "User not found" });

      await VerificationService.sendMobileOtp(user, `${check.country_code} ${check.mobile_number}`);
      return res.json({ message: "Verification code sent to your registered email" });
    } catch (error) {
      console.error("sendMobileOtp error:", error);
      return res.status(500).json({ error: "Could not send verification code" });
    }
  }

  static async verifyMobileOtp(req, res) {
    try {
      const { validateMobileInput, isMobileTaken } = require("../utils/mobileValidation");
      const check = validateMobileInput(req.body?.country_code, req.body?.mobile_number);
      if (!check.ok) return res.status(400).json({ error: check.error });

      const otp = String(req.body?.otp || "").trim();
      if (!/^\d{6}$/.test(otp)) return res.status(400).json({ error: "A 6-digit verification code is required" });

      const user = await User.findByPk(req.user.id);
      if (!user) return res.status(404).json({ error: "User not found" });

      const result = await VerificationService.verify(user.email, VerificationService.PURPOSE.MOBILE, otp);
      if (!result.ok) {
        const messages = {
          expired: "Verification code expired. Please request a new one.",
          too_many_attempts: "Too many incorrect attempts. Please request a new code.",
          invalid: "Invalid verification code.",
        };
        return res.status(400).json({ error: messages[result.reason] || "Invalid code" });
      }

      if (await isMobileTaken(User, check.country_code, check.mobile_number, user.id)) {
        return res.status(409).json({ error: "This mobile number is already registered with another account" });
      }

      await VerificationService.consume(result.record);
      await user.update({
        country_code: check.country_code,
        mobile_number: check.mobile_number,
        mobile_verified: true,
      });

      return res.json({
        message: "Mobile number verified and updated",
        country_code: check.country_code,
        mobile_number: check.mobile_number,
        mobile_verified: true,
      });
    } catch (error) {
      console.error("verifyMobileOtp error:", error);
      return res.status(500).json({ error: "Could not verify mobile number" });
    }
  }

  static async linkGoogle(req, res) {
    try {
      const { token } = req.body || {};
      if (typeof token !== "string" || !token || token.length > 4096) {
        return res.status(400).json({ error: "A Google sign-in token is required." });
      }
      await AuthService.linkGoogleAccount(req.user.id, token);
      return res.json({ message: "Google account linked successfully" });
    } catch (error) {
      const status = {
        GOOGLE_NOT_CONFIGURED: 503,
        GOOGLE_TOKEN_INVALID: 401,
        GOOGLE_EMAIL_UNVERIFIED: 403,
        GOOGLE_ACCOUNT_MISMATCH: 409,
      }[error.code] || 400;
      return res.status(status).json({ error: error.message, code: error.code });
    }
  }

  static async dismissLifetimePopup(req, res) {
    try {
      await User.update({ lifetime_popup_dismissed: true }, { where: { id: req.user.id } });
      return res.json({ success: true });
    } catch (error) {
      console.error("dismissLifetimePopup error:", error);
      return res.status(500).json({ error: "Internal server error" });
    }
  }

  static setAuthCookies(res, accessToken, refreshToken) {
    const isProd = process.env.NODE_ENV === "production";
    res.cookie("accessToken", accessToken, {
      httpOnly: true,
      secure: isProd,
      sameSite: "lax",
      maxAge: 15 * 60 * 1000,
    });

    res.cookie("refreshToken", refreshToken, {
      httpOnly: true,
      secure: isProd,
      sameSite: "lax",
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });
  }

  // --- Email verification --------------------------------------------------

  /**
   * Confirm a registration OTP and start the session.
   *
   * The code is checked against a stored hash with an attempt ceiling; see
   * VerificationService. Only on success is the account marked verified and a
   * token pair issued.
   */
  static async verifyOtp(req, res) {
    try {
      const email = String(req.body?.email || "").toLowerCase().trim();
      const code = String(req.body?.code || "").trim();
      if (!email || !code) {
        return res.status(400).json({ error: "Email and code are required" });
      }

      const result = await VerificationService.verify(
        email,
        VerificationService.PURPOSE.EMAIL,
        code
      );

      if (!result.ok) {
        const messages = {
          expired: "That code has expired. Request a new one.",
          too_many_attempts: "Too many incorrect attempts. Request a new code.",
          invalid: "That code is not correct.",
        };
        return res.status(400).json({ error: messages[result.reason] || messages.invalid });
      }

      const user = await User.findByPk(result.record.user_id);
      if (!user) return res.status(400).json({ error: "That code is not correct." });

      await VerificationService.consume(result.record);
      await user.update({ email_verified: true, verify_step: 2 });

      // Check registration-based lifetime free access campaign (concurrency-safe)
      let lifetimeGrant = { granted: false };
      try {
        const LifetimeCampaignService = require("../services/LifetimeCampaignService");
        lifetimeGrant = await LifetimeCampaignService.claimCampaignSlotIfEligible(user.id);
        if (lifetimeGrant.granted) {
          user.is_premium = true;
          user.lifetime_popup_dismissed = false;
        }
      } catch (campErr) {
        console.error("[verifyOtp] lifetime campaign check failed:", campErr.message);
      }

      const { accessToken, refreshToken } = await AuthService.issueTokens(user, {
        userAgent: req.get("user-agent"),
        ip: req.ip,
      });
      AuthController.setAuthCookies(res, accessToken, refreshToken);

      // Welcome & lifetime emails are best-effort: never fail verification.
      EmailService.sendEmail(
        user.email,
        "Welcome to Protocall",
        EmailService.getWelcomeEmailTemplate(user.display_name || user.name || "there"),
        { userId: user.id, templateKey: "welcome", dedupeKey: `welcome:${user.id}` }
      );
      if (lifetimeGrant.granted && typeof EmailService.getLifetimeAccessTemplate === "function") {
        EmailService.sendEmail(
          user.email,
          "Congratulations! You have Lifetime Free Access to Protocall",
          EmailService.getLifetimeAccessTemplate(user.display_name || user.name || "there"),
          { userId: user.id, templateKey: "lifetime_access", dedupeKey: `lifetime:${user.id}` }
        );
      }

      return res.status(200).json({
        message: "Email verified",
        accessToken,
        refreshToken,
        lifetimeGranted: Boolean(lifetimeGrant.granted),
        user: AuthController.publicUser(user),
      });
    } catch (error) {
      if (BLOCK_CODES.includes(error.code)) return res.status(403).json(blockBody(error));
      console.error("[auth] verifyOtp failed:", error);
      return res.status(500).json({ error: "Could not verify that code" });
    }
  }

  /** Issue a fresh OTP, invalidating any still outstanding. */
  static async resendOtp(req, res) {
    try {
      const email = String(req.body?.email || "").toLowerCase().trim();
      if (!email) return res.status(400).json({ error: "Email is required" });

      const user = await User.findOne({ where: { email } });
      // Same response either way: this endpoint must not report which
      // addresses are registered.
      if (user && !user.email_verified) {
        await VerificationService.sendRegistrationOtp(user);
      }
      return res.status(200).json({ message: "If that account needs verifying, a new code is on its way." });
    } catch (error) {
      console.error("[auth] resendOtp failed:", error);
      return res.status(500).json({ error: "Could not send a new code" });
    }
  }

  // --- Password reset ------------------------------------------------------

  /**
   * Start a reset.
   *
   * Always answers the same way. Reporting "no such account" here would turn
   * the endpoint into a membership oracle — paste a list of addresses, learn
   * which ones hold accounts on a financial platform.
   */
  static async forgotPassword(req, res) {
    const sameAnswer = {
      message: "If an account exists for that address, a reset link is on its way.",
    };
    try {
      const email = String(req.body?.email || "").toLowerCase().trim();
      if (!email) return res.status(400).json({ error: "Email is required" });

      const user = await User.findOne({ where: { email } });
      if (user) {
        // The link base comes from configuration only. Taking it from the
        // Origin/Host headers let anyone request a reset for a victim with
        // `Origin: https://attacker` and receive the victim's token there.
        const base =
          process.env.PUBLIC_APP_URL ||
          (process.env.NODE_ENV === "production" ? null : "http://localhost:5173");
        if (!base) {
          console.error("[auth] PUBLIC_APP_URL is not set; password reset email not sent");
        } else {
          await VerificationService.sendPasswordReset(user, base);
        }
      }
      return res.status(200).json(sameAnswer);
    } catch (error) {
      console.error("[auth] forgotPassword failed:", error);
      // Still the same answer: an internal failure must not leak existence.
      return res.status(200).json(sameAnswer);
    }
  }

  /** Complete a reset, then end every existing session for that account. */
  static async resetPassword(req, res) {
    try {
      const email = String(req.body?.email || "").toLowerCase().trim();
      const token = String(req.body?.token || "").trim();
      const password = String(req.body?.password || "");

      if (!email || !token || !password) {
        return res.status(400).json({ error: "Email, token and a new password are required" });
      }
      if (password.length < 8) {
        return res.status(400).json({ error: "Use at least 8 characters for your new password." });
      }

      const result = await VerificationService.verify(
        email,
        VerificationService.PURPOSE.RESET,
        token
      );
      if (!result.ok) {
        return res.status(400).json({
          error:
            result.reason === "expired"
              ? "That reset link has expired. Request a new one."
              : "That reset link is not valid. Request a new one.",
        });
      }

      const user = await User.findByPk(result.record.user_id);
      if (!user) return res.status(400).json({ error: "That reset link is not valid." });

      await user.update({ password: await bcrypt.hash(password, 10) });
      await VerificationService.consume(result.record);

      /**
       * Revoke every refresh token for the account.
       *
       * Resetting a password is what someone does when they believe it is
       * compromised. Leaving existing sessions alive would let whoever had
       * access keep it, which defeats the point of the reset.
       */
      try {
        await AuthService.revokeAllForUser(user.id);
      } catch (revokeError) {
        console.error("[auth] could not revoke sessions after reset:", revokeError);
      }

      EmailService.sendEmail(
        user.email,
        "Your Protocall password was changed",
        `<div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 32px;">
           <h2 style="color:#6D28D9;">Your password was changed</h2>
           <p>If this was you, there is nothing to do. You have been signed out everywhere and will need to sign in again.</p>
           <p><strong>If this was not you, contact support immediately.</strong></p>
         </div>`
      );

      return res.status(200).json({ message: "Password updated. You can sign in now." });
    } catch (error) {
      console.error("[auth] resetPassword failed:", error);
      return res.status(500).json({ error: "Could not reset the password" });
    }
  }

  /** Response-safe projection of a user record. */
  static publicUser(user) {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      display_name: user.display_name,
      role: user.role,
      app_role: user.app_role,
      profile_image_url: user.profile_image_url,
      is_premium: user.is_premium,
      email_verified: user.email_verified,
    };
  }
}

module.exports = AuthController;
