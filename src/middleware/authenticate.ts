import type { RequestHandler } from "express";
import { AuthSession } from "../models/AuthSession.js";
import { User } from "../models/User.js";
import { Business } from "../models/Business.js";
import { verifyAccessToken } from "../services/token.service.js";

export const authenticate: RequestHandler = async (req, res, next) => {
  const header = req.header("authorization");
  const token = header?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) {
    res.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Authentication is required" } });
    return;
  }
  const claims = verifyAccessToken(token);
  if (!claims) {
    res.status(401).json({ error: { code: "INVALID_ACCESS_TOKEN", message: "Your session has expired" } });
    return;
  }
  const [session, user] = await Promise.all([
    AuthSession.findOne().where("_id").equals(claims.sid),
    User.findOne().where("_id").equals(claims.sub).select("role businessId staffRole status"),
  ]);
  if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now() || !user || user.status === "blocked" || user.status === "inactive") {
    res.status(401).json({ error: { code: "SESSION_REVOKED", message: "Your session is no longer active" } });
    return;
  }
  if (user.businessId) {
    const business = await Business.findOne().where("_id").equals(user.businessId).select("adminSuspendedAt");
    if (business?.adminSuspendedAt) {
      res.status(403).json({ error: { code: "BUSINESS_SUSPENDED", message: "This business has been suspended by the platform. Contact support." } });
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
