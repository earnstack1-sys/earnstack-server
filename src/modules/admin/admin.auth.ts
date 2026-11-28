import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Request, RequestHandler, Response } from "express";
import bcrypt from "bcryptjs";
import { PlatformAdministrator, PlatformAdminSession } from "./admin.models.js";
import { User, UserRole } from "../../models/User.js";
import { env, corsOrigins } from "../../config/env.js";
import { ApiError } from "../../utils/ApiError.js";
import { verifyHuman } from "../../services/turnstile.service.js";
import type { AdminPermission } from "./admin.permissions.js";
import { canAdmin, permissionsForAdmin } from "./admin.permissions.js";

const ADMIN_COOKIE = "earnstack_admin";
const ADMIN_SESSION_MS = 8 * 60 * 60_000;

function hashAdminToken(token: string): string {
  return createHmac("sha256", env.AUTH_ACCESS_TOKEN_SECRET).update(token).digest("hex");
}

function setAdminCookie(res: Response, token: string): void {
  res.cookie(ADMIN_COOKIE, token, {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/admin",
    maxAge: ADMIN_SESSION_MS,
  });
}

function clearAdminCookie(res: Response): void {
  res.clearCookie(ADMIN_COOKIE, {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/admin",
  });
}

function readCookie(request: Request, name: string): string | undefined {
  const cookie = request.headers.cookie?.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  if (!cookie) return undefined;
  try {
    return decodeURIComponent(cookie.slice(name.length + 1));
  } catch {
    return undefined;
  }
}

function safeEqualHex(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left, "hex");
  const rightBuffer = Buffer.from(right, "hex");
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

export const adminLogin: RequestHandler = async (req, res) => {
  await verifyHuman(
    req,
    typeof req.body?.captchaToken === "string" ? req.body.captchaToken : undefined,
    "admin_signin",
  );
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (!email || email.length > 254 || !password || Buffer.byteLength(password, "utf8") > 72) {
    throw new ApiError(401, "Invalid administrator email or password", "INVALID_ADMIN_CREDENTIALS");
  }
  let admin = await PlatformAdministrator.findOne({ email }).select("+passwordHash");
  if (!admin) {
    const linkedUser = await User.findOne()
      .where("email").equals(email)
      .where("role").equals(UserRole.PLATFORM_ADMIN)
      .where("status").equals("active")
      .where("isVerified").equals(true)
      .select("+password");
    if (!linkedUser?.password || !(await bcrypt.compare(password, linkedUser.password))) {
      throw new ApiError(401, "Invalid administrator email or password", "INVALID_ADMIN_CREDENTIALS");
    }
    const activePlatformAdminCount = await User.countDocuments()
      .where("role").equals(UserRole.PLATFORM_ADMIN)
      .where("status").equals("active")
      .where("isVerified").equals(true);
    const explicitlySelected = env.ADMIN_BOOTSTRAP_EMAIL?.toLowerCase() === email;
    if (!explicitlySelected && activePlatformAdminCount !== 1) {
      throw new ApiError(403, "Set ADMIN_BOOTSTRAP_EMAIL to the email of the platform administrator who should own this portal.", "ADMIN_ACCOUNT_NOT_PROVISIONED");
    }
    const orphanedSuperAdmin = await PlatformAdministrator.findOne()
      .where("role").equals("SUPER_ADMIN")
      .where("sourceUserId").exists(false)
      .select("+passwordHash");
    if (orphanedSuperAdmin) {
      orphanedSuperAdmin.sourceUserId = linkedUser._id;
      orphanedSuperAdmin.name = env.ADMIN_BOOTSTRAP_NAME ?? linkedUser.name;
      orphanedSuperAdmin.email = email;
      orphanedSuperAdmin.passwordHash = linkedUser.password;
      await orphanedSuperAdmin.save();
      admin = orphanedSuperAdmin;
    } else {
      if (await PlatformAdministrator.exists({ role: "SUPER_ADMIN" })) {
        throw new ApiError(403, "Your platform administrator account has not been provisioned for this portal. Contact the existing Super Admin.", "ADMIN_ACCOUNT_NOT_PROVISIONED");
      }
      try {
        admin = await PlatformAdministrator.create({
          sourceUserId: linkedUser._id,
          name: env.ADMIN_BOOTSTRAP_NAME ?? linkedUser.name,
          email,
          passwordHash: linkedUser.password,
          role: "SUPER_ADMIN",
          permissions: [],
          status: "active",
        });
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        admin = await PlatformAdministrator.findOne({ email }).select("+passwordHash");
        if (!admin) throw error;
      }
    }
  }
  if (admin.status !== "active") {
    throw new ApiError(401, "Invalid administrator email or password", "INVALID_ADMIN_CREDENTIALS");
  }
  let linkedUser = admin.sourceUserId
    ? await User.findOne().where("_id").equals(admin.sourceUserId).where("role").equals(UserRole.PLATFORM_ADMIN)
      .where("status").equals("active").where("isVerified").equals(true).select("+password")
    : null;
  if (!admin.sourceUserId && admin.role === "SUPER_ADMIN") {
    const candidate = await User.findOne().where("email").equals(email).where("role").equals(UserRole.PLATFORM_ADMIN)
      .where("status").equals("active").where("isVerified").equals(true).select("+password");
    if (candidate?.password && await bcrypt.compare(password, candidate.password)) {
      admin.sourceUserId = candidate._id;
      admin.passwordHash = candidate.password;
      await admin.save();
      linkedUser = candidate;
    }
  }
  const passwordHash = admin.sourceUserId ? linkedUser?.password : admin.passwordHash;
  if (!passwordHash || !(await bcrypt.compare(password, passwordHash))) {
    throw new ApiError(401, "Invalid administrator email or password", "INVALID_ADMIN_CREDENTIALS");
  }

  const secret = randomBytes(48).toString("base64url");
  const session = await PlatformAdminSession.create({
    adminId: admin._id,
    tokenHash: hashAdminToken(secret),
    expiresAt: new Date(Date.now() + ADMIN_SESSION_MS),
  });
  const token = `${session._id.toString()}.${secret}`;
  setAdminCookie(res, token);
  admin.lastLoginAt = new Date();
  await admin.save();
  res.json({
    administrator: {
      id: admin._id.toString(),
      name: admin.name,
      email: admin.email,
      role: admin.role,
      permissions: [...permissionsForAdmin(admin)],
    },
  });
};

export const adminLogout: RequestHandler = async (req, res) => {
  const token = readCookie(req, ADMIN_COOKIE);
  const sessionId = token?.split(".", 1)[0];
  if (sessionId) await PlatformAdminSession.updateOne(
    { _id: sessionId, revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date() } },
  );
  clearAdminCookie(res);
  res.status(204).end();
};

export const adminMe: RequestHandler = async (req, res) => {
  const admin = req.platformAdmin;
  if (!admin) throw new ApiError(401, "Administrator authentication is required", "ADMIN_UNAUTHENTICATED");
  res.json({
    administrator: {
      id: admin._id.toString(),
      name: admin.name,
      email: admin.email,
      role: admin.role,
      permissions: [...permissionsForAdmin(admin)],
    },
  });
};

export const authenticatePlatformAdmin: RequestHandler = async (req, _res, next) => {
  try {
    const token = readCookie(req, ADMIN_COOKIE);
    const separator = token?.indexOf(".") ?? -1;
    if (separator <= 0 || !token) throw new ApiError(401, "Administrator authentication is required", "ADMIN_UNAUTHENTICATED");
    const sessionId = token.slice(0, separator);
    const secret = token.slice(separator + 1);
    if (!/^[a-f\d]{24}$/i.test(sessionId) || secret.length < 32) {
      throw new ApiError(401, "Administrator session is invalid", "ADMIN_SESSION_INVALID");
    }
    const session = await PlatformAdminSession.findOne({ _id: sessionId }).select("+tokenHash");
    if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now()
      || !safeEqualHex(session.tokenHash, hashAdminToken(secret))) {
      throw new ApiError(401, "Administrator session has expired", "ADMIN_SESSION_EXPIRED");
    }
    const admin = await PlatformAdministrator.findOne({ _id: session.adminId, status: "active" });
    if (!admin) throw new ApiError(401, "Administrator account is not active", "ADMIN_ACCOUNT_INACTIVE");
    if (admin.sourceUserId && !(await User.exists({
      _id: admin.sourceUserId,
      role: UserRole.PLATFORM_ADMIN,
      status: "active",
      isVerified: true,
    }))) {
      throw new ApiError(401, "The linked platform administrator account is not active", "ADMIN_ACCOUNT_INACTIVE");
    }
    req.platformAdmin = admin;
    req.platformAdminSessionId = session._id.toString();
    next();
  } catch (error) {
    next(error);
  }
};

export function requireAdminPermission(permission: AdminPermission): RequestHandler {
  return (req, _res, next) => {
    const admin = req.platformAdmin;
    if (!admin) {
      next(new ApiError(401, "Administrator authentication is required", "ADMIN_UNAUTHENTICATED"));
      return;
    }
    if (!canAdmin(admin, permission)) {
      next(new ApiError(403, "You do not have permission to perform this administrative action", "ADMIN_PERMISSION_REQUIRED"));
      return;
    }
    next();
  };
}

export function verifyAdminOrigin(req: Request): void {
  const origin = req.header("origin");
  if (origin && !corsOrigins.includes(origin)) {
    throw new ApiError(403, "Origin is not allowed", "ADMIN_ORIGIN_NOT_ALLOWED");
  }
}
