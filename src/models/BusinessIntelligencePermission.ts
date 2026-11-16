import mongoose, { Schema, Types } from "mongoose";

export const BUSINESS_INTELLIGENCE_CONSENT_VERSION = "2026-11-10";
export const BUSINESS_INTELLIGENCE_SCOPE = [
  "business_profile",
  "customers",
  "invoices",
  "inventory",
  "cashback",
  "online_store",
  "reports",
] as const;

export interface BusinessIntelligencePermissionRecord {
  businessId: Types.ObjectId;
  status: "active" | "revoked";
  grantedBy: Types.ObjectId;
  scope: string[];
  consentVersion: string;
  consentText: string;
  permissionVersion: number;
  grantedAt: Date;
  revokedAt?: Date;
  lastAccessAt?: Date;
  updatedAt: Date;
}

const BusinessIntelligencePermissionSchema = new Schema<BusinessIntelligencePermissionRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true, unique: true },
  status: { type: String, enum: ["active", "revoked"], required: true, default: "active" },
  grantedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  scope: { type: [String], required: true, default: [] },
  consentVersion: { type: String, required: true },
  consentText: { type: String, required: true, maxlength: 2000 },
  permissionVersion: { type: Number, min: 0, default: 0 },
  grantedAt: { type: Date, required: true },
  revokedAt: Date,
  lastAccessAt: Date,
}, { timestamps: true, collection: "businessintelligencepermissions" });

export const BusinessIntelligencePermission =
  (mongoose.models.BusinessIntelligencePermission as mongoose.Model<BusinessIntelligencePermissionRecord> | undefined)
  ?? mongoose.model<BusinessIntelligencePermissionRecord>("BusinessIntelligencePermission", BusinessIntelligencePermissionSchema);
