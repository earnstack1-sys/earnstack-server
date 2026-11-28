import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { corsOrigins, env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { AuthSession } from "../models/AuthSession.js";
import { Business } from "../models/Business.js";
import { User, UserRole } from "../models/User.js";
import { LoginAttempt } from "../models/LoginAttempt.js";
import {
  clearRefreshCookie,
  createAccessToken,
  hashRefreshToken,
  issueSession,
  isValidSessionId,
  readRefreshCookie,
  revokeSession,
  setRefreshCookie,
  toPublicUser,
  verifyAccessToken,
} from "../services/token.service.js";
import { renderEmail, sendEmail } from "../services/email.service.js";
import { verifyHuman } from "../services/turnstile.service.js";

const failedLoginThreshold = 4;
const loginLockoutMs = 3 * 60_000;
const resetEmailThreshold = 8;
const resetEmailCooldownMs = 24 * 60 * 60_000;

const credentialsSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
  captchaToken: z.string().trim().min(1).max(2048).optional(),
});
const staffCredentialsSchema = z.object({
  name: z.string().trim().min(1).max(120),
  staffTagId: z.string().trim().min(1).max(128),
  captchaToken: z.string().trim().min(1).max(2048).optional(),
});
const pinCredentialsSchema = z.object({
  email: z.string().trim().email().max(254),
  pin: z.string().min(4).max(32),
  captchaToken: z.string().trim().min(1).max(2048).optional(),
});
const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8).max(128),
});

function publishSession(
  res: Parameters<RequestHandler>[1],
  session: Awaited<ReturnType<typeof issueSession>>,
  mobile: boolean,
): void {
  setRefreshCookie(res, session.refreshToken);
  const { refreshToken, ...webSession } = session;
  res.status(200).json(mobile ? { ...webSession, refreshToken } : webSession);
}

function failLogin(
  res: Parameters<RequestHandler>[1],
  message = "Email or password is incorrect. Check your details and try again.",
): void {
  res
    .status(401)
    .json({ error: { code: "INVALID_CREDENTIALS", message }, message });
}

function respondLoginLocked(res: Parameters<RequestHandler>[1], seconds: number): void {
  const retryAfterSeconds = Math.max(1, seconds);
  const message = `Too many unsuccessful sign-in attempts. Try again in ${Math.floor(retryAfterSeconds / 60)}:${String(retryAfterSeconds % 60).padStart(2, "0")}. If you forgot your password, use Forgot password to request a reset link.`;
  res.setHeader("Retry-After", String(retryAfterSeconds));
  res.status(429).json({
    error: { code: "LOGIN_LOCKED", message, retryAfterSeconds },
    message,
    retryAfterSeconds,
  });
}

function loginAttemptKey(email: string, ip: string): string {
  return createHmac("sha256", env.AUTH_ACCESS_TOKEN_SECRET)
    .update(`${email.toLowerCase()}\n${ip}`)
    .digest("hex");
}

async function sendRepeatedFailureResetEmail(user: InstanceType<typeof User>): Promise<void> {
  if (!user.email) return;
  const now = new Date();
  const resetToken = randomBytes(32).toString("hex");
  const sentAfter = new Date(now.getTime() - resetEmailCooldownMs);
  const claimed = await User.updateOne({
    _id: user._id,
    $or: [
      { loginResetEmailSentAt: { $exists: false } },
      { loginResetEmailSentAt: { $lte: sentAfter } },
    ],
  }, { $set: {
    loginResetEmailSentAt: now,
    resetPasswordToken: resetToken,
    resetPasswordExpires: new Date(now.getTime() + 60 * 60_000),
  } });
  if (claimed.modifiedCount !== 1) return;
  const resetUrl = `${env.CLIENT_APP_URL}/auth/reset-password?token=${encodeURIComponent(resetToken)}`;
  try {
    await sendEmail({
      to: user.email,
      from: env.EMAIL_FROM,
      subject: "Reset your EarnStack password",
      html: renderEmail({
        title: "Need help signing in?",
        recipientName: user.name,
        contentHtml: "<p>We noticed several unsuccessful attempts to sign in to your EarnStack account. If you have forgotten your password, use the button below to choose a new one. If this was not you, you can ignore this email.</p>",
        action: { label: "Reset password", url: resetUrl },
      }),
    });
  } catch (error) {
    await User.updateOne({ _id: user._id, loginResetEmailSentAt: now }, {
      $unset: { loginResetEmailSentAt: 1, resetPasswordToken: 1, resetPasswordExpires: 1 },
    });
    throw error;
  }
}

async function recordFailedLogin(key: string, user: InstanceType<typeof User> | null): Promise<{ retryAfterSeconds?: number }> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 24 * 60 * 60_000);
  const existingAttempt = await LoginAttempt.findOne().where("key").equals(key);
  if (existingAttempt && existingAttempt.expiresAt.getTime() <= now.getTime()) {
    await LoginAttempt.updateOne({ key }, { $set: { failedAttempts: 1, expiresAt }, $unset: { lockedUntil: 1 } });
  } else {
    try {
      await LoginAttempt.updateOne({ key }, { $inc: { failedAttempts: 1 }, $set: { expiresAt } }, { upsert: true });
    } catch (error) {
      // Concurrent first attempts can race on the unique key. Retry the increment
      // against the record that won the upsert rather than losing a failed try.
      if (error && typeof error === "object" && "code" in error && error.code === 11000) {
        await LoginAttempt.updateOne({ key }, { $inc: { failedAttempts: 1 }, $set: { expiresAt } });
      } else throw error;
    }
  }
  const attempt = await LoginAttempt.findOne().where("key").equals(key);
  const attempts = attempt?.failedAttempts ?? 0;
  if (attempts >= resetEmailThreshold && attempts % failedLoginThreshold === 0 && user) {
    void sendRepeatedFailureResetEmail(user).catch((error) => logger.warn({ err: error }, "Repeated sign-in alert email could not be delivered"));
  }
  if (attempts >= failedLoginThreshold && attempts % failedLoginThreshold === 0) {
    await LoginAttempt.updateOne({ key }, { $set: { lockedUntil: new Date(now.getTime() + loginLockoutMs), expiresAt } });
    return { retryAfterSeconds: Math.ceil(loginLockoutMs / 1000) };
  }
  return {};
}

async function linkOwnedBusiness(
  user: InstanceType<typeof User>,
): Promise<void> {
  if (user.role !== UserRole.BUSINESS_ADMIN || user.businessId) return;
  const business = await Business.findOne()
    .where("ownerId")
    .equals(user._id)
    .select("_id");
  if (!business) return;
  user.businessId = business._id;
  await user.save();
}

export const login: RequestHandler = async (req, res) => {
  const parsed = credentialsSchema.safeParse(req.body);
  if (!parsed.success) {
    failLogin(res);
    return;
  }
  await verifyHuman(req, parsed.data.captchaToken, "signin");
  const email = parsed.data.email.toLowerCase();
  const attemptKey = loginAttemptKey(email, req.ip || req.socket.remoteAddress || "unknown");
  const priorAttempt = await LoginAttempt.findOne()
    .where("key").equals(attemptKey)
    .where("expiresAt").gt(Date.now());
  if (priorAttempt?.lockedUntil && priorAttempt.lockedUntil.getTime() > Date.now()) {
    respondLoginLocked(res, Math.ceil((priorAttempt.lockedUntil.getTime() - Date.now()) / 1000));
    return;
  }
  const user = await User.findOne()
    .where("email")
    .equals(email);
  if (
    !user?.password ||
    !(await bcrypt.compare(parsed.data.password, user.password))
  ) {
    const result = await recordFailedLogin(attemptKey, user);
    if (result.retryAfterSeconds) { respondLoginLocked(res, result.retryAfterSeconds); return; }
    failLogin(res);
    return;
  }
  await LoginAttempt.deleteOne({ key: attemptKey });
  if (user.status === "inactive") {
    if (user.deletionScheduledFor && user.deletionScheduledFor.getTime() > Date.now()) {
      res.status(403).json({ error: { code: "ACCOUNT_DELETION_PENDING", message: "This account is inactive and scheduled for deletion. Sign in within 30 days to restore it." }, message: "This account is inactive and scheduled for deletion. Sign in within 30 days to restore it." });
    } else {
      failLogin(res, "This account is inactive and its recovery period has ended. Contact support.");
    }
    return;
  }
  if (user.isVerified === false) {
    failLogin(res, "Email not verified. Please check your inbox.");
    return;
  }
  if (user.status === "blocked") {
    res
      .status(403)
      .json({
        error: { code: "ACCOUNT_BLOCKED", message: "This account is blocked. Contact EarnStack support if you think this is a mistake." },
        message: "This account is blocked. Contact EarnStack support if you think this is a mistake.",
      });
    return;
  }
  if (user.status === "pending") {
    // Pending business accounts can authenticate to complete onboarding, matching the current web flow.
  }
  await linkOwnedBusiness(user);
  if (
    user.businessId &&
    (
      await Business.findOne()
        .where("_id")
        .equals(user.businessId)
        .select("adminSuspendedAt")
    )?.adminSuspendedAt
  ) {
    failLogin(
      res,
      "This business has been suspended by the platform. Please contact support.",
    );
    return;
  }
  const session = await issueSession(user);
  publishSession(res, session, req.header("x-client-type") === "mobile");
};

export const cancelAccountDeletion: RequestHandler = async (req, res) => {
  const parsed = credentialsSchema.safeParse(req.body);
  if (!parsed.success) { failLogin(res); return; }
  const user = await User.findOne().where("email").equals(parsed.data.email.toLowerCase());
  if (!user?.password || !(await bcrypt.compare(parsed.data.password, user.password))) { failLogin(res); return; }
  if (user.status !== "inactive" || !user.deletionScheduledFor || user.deletionScheduledFor.getTime() <= Date.now()) {
    res.status(410).json({ error: { code: "ACCOUNT_RECOVERY_EXPIRED", message: "This account is no longer within its 30-day recovery period." }, message: "This account is no longer within its 30-day recovery period." });
    return;
  }
  user.status = "active";
  user.set({ deactivationRequestedAt: undefined, deletionScheduledFor: undefined });
  await user.save();
  res.json({ restored: true, message: "Account deletion cancelled. You can sign in now." });
};

export const staffLogin: RequestHandler = async (req, res) => {
  const parsed = staffCredentialsSchema.safeParse(req.body);
  if (!parsed.success) {
    failLogin(res, "Please enter your staff name and staff ID");
    return;
  }
  await verifyHuman(req, parsed.data.captchaToken, "staff_signin");
  const user = await User.findOne()
    .where("name")
    .equals(parsed.data.name)
    .where("staffTagId")
    .equals(parsed.data.staffTagId);
  if (!user || user.role !== UserRole.STAFF || !user.businessId) {
    failLogin(
      res,
      "Incorrect staff details. Please check with your business administrator.",
    );
    return;
  }
  const business = await Business.findOne()
    .where("_id")
    .equals(user.businessId);
  if (!business) {
    failLogin(res, "Business not found.");
    return;
  }
  if (business.adminSuspendedAt) {
    failLogin(
      res,
      "This business has been suspended by the platform. Please contact support.",
    );
    return;
  }
  if (business.platformBlocked) {
    failLogin(
      res,
      "This business has been blocked by the platform. Please contact support.",
    );
    return;
  }
  if (business.isActive === false) {
    failLogin(
      res,
      "This business is inactive. Please contact support for assistance.",
    );
    return;
  }
  if (user.status === "blocked" || user.status === "inactive") {
    failLogin(
      res,
      "This staff account is blocked. Contact your administrator.",
    );
    return;
  }
  const session = await issueSession(user);
  publishSession(res, session, req.header("x-client-type") === "mobile");
};

export const supportPinLogin: RequestHandler = async (req, res) => {
  const parsed = pinCredentialsSchema.safeParse(req.body);
  if (!parsed.success) {
    failLogin(res, "Invalid or expired PIN");
    return;
  }
  await verifyHuman(req, parsed.data.captchaToken, "support_pin");
  const user = await User.findOne()
    .where("email")
    .equals(parsed.data.email.toLowerCase());
  if (
    !user ||
    !user.securityPin ||
    !user.securityPinExpires ||
    user.status === "blocked" || user.status === "inactive"
  ) {
    failLogin(res, "Invalid or expired PIN");
    return;
  }
  const now = new Date();
  if (user.securityPinExpires.getTime() <= now.getTime()) {
    user.set({
      securityPin: undefined,
      securityPinExpires: undefined,
      securityPinAttempts: 0,
    });
    await user.save();
    failLogin(res, "Invalid or expired PIN");
    return;
  }
  if (
    user.securityPinLastAttempt &&
    now.getTime() - user.securityPinLastAttempt.getTime() < 60_000 &&
    user.securityPinAttempts >= 5
  ) {
    res.status(429).json({ message: "Too many attempts. Try again later." });
    return;
  }
  user.securityPinLastAttempt = now;
  user.securityPinAttempts += 1;
  const pinMatches =
    user.securityPin.length === parsed.data.pin.length &&
    timingSafeEqual(
      Buffer.from(user.securityPin),
      Buffer.from(parsed.data.pin),
    );
  if (!pinMatches) {
    await user.save();
    failLogin(res, "Invalid or expired PIN");
    return;
  }
  user.set({
    securityPin: undefined,
    securityPinExpires: undefined,
    securityPinAttempts: 0,
  });
  await user.save();
  const session = await issueSession(user);
  publishSession(res, session, req.header("x-client-type") === "mobile");
};

function validOrigin(req: Parameters<RequestHandler>[0]): boolean {
  const origin = req.header("origin");
  return !origin || corsOrigins.includes(origin);
}

function splitRefreshToken(
  token: string | undefined,
): { sessionId: string; secret: string } | undefined {
  if (!token) return undefined;
  const separator = token.indexOf(".");
  if (separator < 1) return undefined;
  const sessionId = token.slice(0, separator);
  const secret = token.slice(separator + 1);
  return isValidSessionId(sessionId) && secret.length >= 32
    ? { sessionId, secret }
    : undefined;
}

export const refreshSession: RequestHandler = async (req, res) => {
  const bodyToken =
    typeof req.body?.refreshToken === "string"
      ? req.body.refreshToken
      : undefined;
  const cookieToken = readRefreshCookie(req.headers.cookie);
  const fromCookie = !bodyToken;
  if (fromCookie && !validOrigin(req)) {
    res.status(403).json({ message: "Origin is not allowed" });
    return;
  }
  const parts = splitRefreshToken(bodyToken ?? cookieToken);
  if (!parts) {
    clearRefreshCookie(res);
    res.status(401).json({ message: "Refresh token is invalid or expired" });
    return;
  }
  const session = await AuthSession.findOne()
    .where("_id")
    .equals(parts.sessionId)
    .select("+refreshTokenHash");
  if (
    !session ||
    session.revokedAt ||
    session.expiresAt.getTime() <= Date.now()
  ) {
    clearRefreshCookie(res);
    res.status(401).json({ message: "Refresh token is invalid or expired" });
    return;
  }
  const expected = Buffer.from(session.refreshTokenHash, "hex");
  const received = Buffer.from(hashRefreshToken(parts.secret), "hex");
  if (
    expected.length !== received.length ||
    !timingSafeEqual(expected, received)
  ) {
    await revokeSession(parts.sessionId);
    clearRefreshCookie(res);
    res
      .status(401)
      .json({ message: "Refresh token reuse detected; please sign in again" });
    return;
  }
  const user = await User.findOne().where("_id").equals(session.userId);
  if (!user || user.status === "blocked" || user.status === "inactive") {
    await revokeSession(parts.sessionId);
    clearRefreshCookie(res);
    res.status(401).json({ message: "Account is not active" });
    return;
  }

  await linkOwnedBusiness(user);
  const nextSecret = randomBytes(48).toString("base64url");
  session.refreshTokenHash = hashRefreshToken(nextSecret);
  session.expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  await session.save();
  const refreshToken = `${session._id.toString()}.${nextSecret}`;
  setRefreshCookie(res, refreshToken);
  const result = {
    accessToken: createAccessToken(user._id.toString(), session._id.toString()),
    expiresIn: 15 * 60,
    user: toPublicUser(user),
  };
  res.json(bodyToken ? { ...result, refreshToken } : result);
};

export const logout: RequestHandler = async (req, res) => {
  const mobileToken =
    typeof req.body?.refreshToken === "string"
      ? req.body.refreshToken
      : undefined;
  const cookieToken = readRefreshCookie(req.headers.cookie);
  if (!mobileToken && !validOrigin(req)) {
    res.status(403).json({ message: "Origin is not allowed" });
    return;
  }
  const parts = splitRefreshToken(mobileToken ?? cookieToken);
  if (parts) {
    const session = await AuthSession.findOne()
      .where("_id")
      .equals(parts.sessionId)
      .select("+refreshTokenHash");
    if (session && !session.revokedAt) {
      const expected = Buffer.from(session.refreshTokenHash, "hex");
      const received = Buffer.from(hashRefreshToken(parts.secret), "hex");
      if (
        expected.length === received.length &&
        timingSafeEqual(expected, received)
      ) {
        await revokeSession(parts.sessionId);
      }
    }
  }
  const access = req.header("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  const claims = access ? verifyAccessToken(access) : null;
  if (claims) await revokeSession(claims.sid);
  clearRefreshCookie(res);
  res.json({ success: true });
};

export const getAuthSession: RequestHandler = async (req, res) => {
  const user = await User.findOne().where("_id").equals(req.auth?.userId);
  if (!user) {
    res.status(401).json({ message: "Authentication is required" });
    return;
  }
  res.json({ user: toPublicUser(user) });
};

export const changePassword: RequestHandler = async (req, res) => {
  const parsed = passwordChangeSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({
        message:
          "Current password and a new password of at least 8 characters are required",
      });
    return;
  }
  const user = await User.findOne().where("_id").equals(req.auth?.userId);
  if (
    !user?.password ||
    !(await bcrypt.compare(parsed.data.currentPassword, user.password))
  ) {
    res.status(401).json({ message: "Current password is incorrect" });
    return;
  }
  const candidate = parsed.data.newPassword;
  if (
    !/[A-Z]/.test(candidate) ||
    !/[a-z]/.test(candidate) ||
    !/\d/.test(candidate)
  ) {
    res
      .status(400)
      .json({
        message:
          "Password must contain at least one uppercase letter, one lowercase letter, and one number",
      });
    return;
  }
  if (await bcrypt.compare(candidate, user.password)) {
    res
      .status(400)
      .json({
        message: "New password must be different from current password",
      });
    return;
  }
  user.password = await bcrypt.hash(candidate, 12);
  await user.save();
  await AuthSession.updateMany(
    {
      userId: user._id,
      _id: { $ne: req.auth?.sessionId },
      revokedAt: { $exists: false },
    },
    { $set: { revokedAt: new Date() } },
  );
  res.json({ success: true, message: "Password changed successfully" });
};

export const isCookieOriginAllowed = validOrigin;
