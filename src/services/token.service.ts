import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Types } from "mongoose";
import { env } from "../config/env.js";
import { AuthSession } from "../models/AuthSession.js";
import { User, type UserRole } from "../models/User.js";

const ACCESS_TTL_SECONDS = 15 * 60;
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const REFRESH_COOKIE = "earnstack_refresh";

export interface AccessClaims {
  sub: string;
  sid: string;
  iat: number;
  exp: number;
}

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function sign(value: string): Buffer {
  return createHmac("sha256", env.AUTH_ACCESS_TOKEN_SECRET).update(value).digest();
}

export function createAccessToken(userId: string, sessionId: string): string {
  const now = Math.floor(Date.now() / 1000);
  const content = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: userId, sid: sessionId, iat: now, exp: now + ACCESS_TTL_SECONDS })}`;
  return `${content}.${sign(content).toString("base64url")}`;
}

export function verifyAccessToken(token: string): AccessClaims | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, payloadPart, signature] = parts;
  if (!header || !payloadPart || !signature) return null;
  try {
    const metadata = JSON.parse(Buffer.from(header, "base64url").toString("utf8")) as { alg?: unknown; typ?: unknown };
    if (metadata.alg !== "HS256" || metadata.typ !== "JWT") return null;
  } catch {
    return null;
  }
  const content = `${header}.${payloadPart}`;
  const expected = sign(content);
  let received: Buffer;
  try {
    received = Buffer.from(signature, "base64url");
  } catch {
    return null;
  }
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8")) as Partial<AccessClaims>;
    if (typeof payload.sub !== "string" || typeof payload.sid !== "string" || typeof payload.exp !== "number" || payload.exp <= Math.floor(Date.now() / 1000)) return null;
    return payload as AccessClaims;
  } catch {
    return null;
  }
}

export function hashRefreshToken(token: string): string {
  return createHmac("sha256", env.AUTH_ACCESS_TOKEN_SECRET).update(token).digest("hex");
}

export function readRefreshCookie(cookieHeader = ""): string | undefined {
  const pair = cookieHeader.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${REFRESH_COOKIE}=`));
  if (!pair) return undefined;
  try {
    return decodeURIComponent(pair.slice(REFRESH_COOKIE.length + 1));
  } catch {
    return undefined;
  }
}

export function setRefreshCookie(res: import("express").Response, token: string): void {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/v1/auth",
    maxAge: REFRESH_TTL_MS,
  });
}

export function clearRefreshCookie(res: import("express").Response): void {
  res.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/v1/auth",
  });
}

export interface PublicUser {
  id: string;
  name: string;
  email?: string;
  userRole: UserRole;
  businessId?: string;
  isVerified?: boolean;
  staffRole?: string;
  platformBlocked?: boolean;
  isActive?: boolean;
  status?: string;
  googleLinked: boolean;
}

export function toPublicUser(user: InstanceType<typeof User>): PublicUser {
  const accountFlags = user as typeof user & { platformBlocked?: boolean; isActive?: boolean };
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    userRole: user.role,
    businessId: user.businessId?.toString(),
    isVerified: user.isVerified,
    staffRole: user.staffRole,
    platformBlocked: accountFlags.platformBlocked,
    isActive: accountFlags.isActive,
    status: user.status,
    googleLinked: Boolean(user.googleSubject),
  };
}

export async function issueSession(user: InstanceType<typeof User>): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: PublicUser;
}> {
  const refreshSecret = randomBytes(48).toString("base64url");
  const session = await AuthSession.create({
    userId: user._id,
    refreshTokenHash: hashRefreshToken(refreshSecret),
    expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
  });
  const refreshToken = `${session._id.toString()}.${refreshSecret}`;
  return {
    accessToken: createAccessToken(user._id.toString(), session._id.toString()),
    refreshToken,
    expiresIn: ACCESS_TTL_SECONDS,
    user: toPublicUser(user),
  };
}

export async function revokeSession(sessionId: string): Promise<void> {
  if (!Types.ObjectId.isValid(sessionId)) return;
  await AuthSession.updateOne({ _id: sessionId, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
}

export function isValidSessionId(value: string): boolean {
  return Types.ObjectId.isValid(value);
}
