import type { Request } from "express";
import type { Types } from "mongoose";
import { PlatformAdminAudit } from "./admin.models.js";

export async function writeAdminAudit(
  req: Request,
  input: {
    action: string;
    resourceType: string;
    resourceId?: string;
    businessId?: Types.ObjectId | string;
    previousValue?: Record<string, unknown>;
    newValue?: Record<string, unknown>;
    reason?: string;
  },
): Promise<void> {
  const admin = req.platformAdmin;
  if (!admin) throw new Error("Cannot audit an action without an authenticated administrator");
  await PlatformAdminAudit.create({
    adminId: admin._id,
    adminEmail: admin.email,
    ...input,
    ipAddress: req.ip,
    requestId: req.requestId,
  });
}
