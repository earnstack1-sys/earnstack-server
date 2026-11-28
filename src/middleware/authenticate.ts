import type { RequestHandler } from "express";
import { AuthSession } from "../models/AuthSession.js";
import { User } from "../models/User.js";
import { Business } from "../models/Business.js";
import { verifyAccessToken } from "../services/token.service.js";

function authenticationError(res: Parameters<RequestHandler>[1], status: number, code: string, message: string): void {
  res.status(status).json({ success: false, code, message, error: { code, message } });
}

export const authenticate: RequestHandler = async (req, res, next) => {
  const header = req.header("authorization");
  const token = header?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) {
    authenticationError(res, 401, "AUTHENTICATION_REQUIRED", "Sign in to continue.");
    return;
  }
  const claims = verifyAccessToken(token);
  if (!claims) {
    authenticationError(res, 401, "SESSION_EXPIRED", "Your session has expired. Sign in again to continue.");
    return;
  }
  const [session, user] = await Promise.all([
    AuthSession.findOne().where("_id").equals(claims.sid),
    User.findOne().where("_id").equals(claims.sub).select("role businessId staffRole status"),
  ]);
  if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now() || !user || user.status === "blocked" || user.status === "inactive") {
    authenticationError(res, 401, "SESSION_EXPIRED", "Your session is no longer active. Sign in again to continue.");
    return;
  }
  if (user.businessId) {
    const business = await Business.findOne().where("_id").equals(user.businessId).select("adminSuspendedAt");
    if (business?.adminSuspendedAt) {
      authenticationError(res, 403, "BUSINESS_SUSPENDED", "This business account is currently suspended. Contact EarnStack support for help.");
      return;
    }
  }
  req.auth = {
    userId: user._id.toString(),
    role: user.role,
    businessId: user.businessId?.toString(),
    staffRole: user.staffRole,
    sessionId: session._id.toString(),
  };
  next();
};
