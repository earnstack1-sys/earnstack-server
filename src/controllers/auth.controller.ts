import { randomBytes, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { corsOrigins } from "../config/env.js";
import { AuthSession } from "../models/AuthSession.js";
import { Business } from "../models/Business.js";
import { User, UserRole } from "../models/User.js";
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

const credentialsSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
});
const staffCredentialsSchema = z.object({
  name: z.string().trim().min(1).max(120),
  staffTagId: z.string().trim().min(1).max(128),
});
const pinCredentialsSchema = z.object({
  email: z.string().trim().email().max(254),
  pin: z.string().min(4).max(32),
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
  message = "Invalid email or password",
): void {
  res
    .status(401)
    .json({ error: { code: "INVALID_CREDENTIALS", message }, message });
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
  const user = await User.findOne()
    .where("email")
    .equals(parsed.data.email.toLowerCase());
  if (
    !user?.password ||
    !(await bcrypt.compare(parsed.data.password, user.password))
  ) {
    failLogin(res);
    return;
  }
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
        error: { code: "ACCOUNT_BLOCKED", message: "ACCOUNT_BLOCKED" },
        message: "ACCOUNT_BLOCKED",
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
