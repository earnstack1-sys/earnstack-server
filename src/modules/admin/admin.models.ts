import mongoose, { Schema, Types } from "mongoose";

export type AdminRole = "SUPER_ADMIN" | "ADMIN" | "SUPPORT_ADMIN";
export type AdminStatus = "active" | "suspended";

export interface PlatformAdministratorRecord {
  _id: Types.ObjectId;
  name: string;
  email: string;
  sourceUserId?: Types.ObjectId;
  passwordHash: string;
  role: AdminRole;
  permissions: string[];
  suspendedAt?: Date;
  status: AdminStatus;
  lastLoginAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const PlatformAdministratorSchema = new Schema<PlatformAdministratorRecord>({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
  sourceUserId: { type: Schema.Types.ObjectId, ref: "User", unique: true, sparse: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ["SUPER_ADMIN", "ADMIN", "SUPPORT_ADMIN"], required: true },
  permissions: { type: [String], default: [] },
  status: { type: String, enum: ["active", "suspended"], default: "active", required: true },
  suspendedAt: Date,
  lastLoginAt: Date,
}, { timestamps: true, collection: "platformadministrators" });

export const PlatformAdministrator =
  (mongoose.models.PlatformAdministrator as mongoose.Model<PlatformAdministratorRecord> | undefined)
  ?? mongoose.model<PlatformAdministratorRecord>("PlatformAdministrator", PlatformAdministratorSchema);

export interface PlatformAdminSessionRecord {
  adminId: Types.ObjectId;
  tokenHash: string;
  expiresAt: Date;
  revokedAt?: Date;
  createdAt: Date;
}

const PlatformAdminSessionSchema = new Schema<PlatformAdminSessionRecord>({
  adminId: { type: Schema.Types.ObjectId, ref: "PlatformAdministrator", required: true, index: true },
  tokenHash: { type: String, required: true, select: false },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
  revokedAt: Date,
}, { timestamps: { createdAt: true, updatedAt: false }, collection: "platformadminsessions" });

export const PlatformAdminSession =
  (mongoose.models.PlatformAdminSession as mongoose.Model<PlatformAdminSessionRecord> | undefined)
  ?? mongoose.model<PlatformAdminSessionRecord>("PlatformAdminSession", PlatformAdminSessionSchema);

export interface PlatformAdminAuditRecord {
  adminId: Types.ObjectId;
  adminEmail: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  businessId?: Types.ObjectId;
  previousValue?: Record<string, unknown>;
  newValue?: Record<string, unknown>;
  reason?: string;
  ipAddress?: string;
  requestId?: string;
  createdAt: Date;
}

const PlatformAdminAuditSchema = new Schema<PlatformAdminAuditRecord>({
  adminId: { type: Schema.Types.ObjectId, ref: "PlatformAdministrator", required: true, index: true },
  adminEmail: { type: String, required: true },
  action: { type: String, required: true, maxlength: 120, index: true },
  resourceType: { type: String, required: true, maxlength: 80, index: true },
  resourceId: { type: String, maxlength: 120 },
  businessId: { type: Schema.Types.ObjectId, ref: "Business", index: true },
  previousValue: Schema.Types.Mixed,
  newValue: Schema.Types.Mixed,
  reason: { type: String, maxlength: 1000 },
  ipAddress: { type: String, maxlength: 80 },
  requestId: { type: String, maxlength: 128 },
}, { timestamps: { createdAt: true, updatedAt: false }, collection: "platformadminauditlogs" });

PlatformAdminAuditSchema.index({ createdAt: -1 });
export const PlatformAdminAudit =
  (mongoose.models.PlatformAdminAudit as mongoose.Model<PlatformAdminAuditRecord> | undefined)
  ?? mongoose.model<PlatformAdminAuditRecord>("PlatformAdminAudit", PlatformAdminAuditSchema);
