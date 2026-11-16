import mongoose, { Schema, Types, model } from "mongoose";
import type { DeveloperApiScope } from "../config/developer-api-scopes.js";

export interface ApiKeyRecord {
  _id: Types.ObjectId;
  businessId: Types.ObjectId;
  integrationId: Types.ObjectId;
  name: string;
  description: string;
  keyPrefix: string;
  hashedSecret: string;
  environment: "test" | "live";
  scopes: DeveloperApiScope[];
  status: "active" | "revoked" | "expired";
  expiresAt?: Date;
  rotationExpiresAt?: Date;
  lastUsedAt?: Date;
  createdBy: Types.ObjectId;
  revokedAt?: Date;
  revokedBy?: Types.ObjectId;
  rotatedFrom?: Types.ObjectId;
  archivedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const ApiKeySchema = new Schema<ApiKeyRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true },
  integrationId: { type: Schema.Types.ObjectId, ref: "ApiIntegration", required: true },
  name: { type: String, trim: true, required: true, maxlength: 120 },
  description: { type: String, trim: true, maxlength: 500, default: "" },
  keyPrefix: { type: String, required: true, unique: true, select: true },
  hashedSecret: { type: String, required: true, select: false },
  environment: { type: String, enum: ["test", "live"], required: true },
  scopes: { type: [String], required: true, default: [] },
  status: { type: String, enum: ["active", "revoked", "expired"], default: "active" },
  expiresAt: Date,
  rotationExpiresAt: Date,
  lastUsedAt: Date,
  createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  revokedAt: Date,
  revokedBy: { type: Schema.Types.ObjectId, ref: "User" },
  rotatedFrom: { type: Schema.Types.ObjectId, ref: "ApiKey" },
  archivedAt: Date,
}, { timestamps: true, collection: "apikeys" });

ApiKeySchema.index({ businessId: 1, createdAt: -1 });
ApiKeySchema.index({ integrationId: 1, createdAt: -1 });
ApiKeySchema.index({ businessId: 1, status: 1 });

export const ApiKey: mongoose.Model<ApiKeyRecord> = (mongoose.models.ApiKey as mongoose.Model<ApiKeyRecord> | undefined)
  ?? model<ApiKeyRecord>("ApiKey", ApiKeySchema);
