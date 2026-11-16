import mongoose, { Schema, Types } from "mongoose";

export const SUBSCRIPTION_MIGRATION_VERSION = "subscription-entitlements-v1";

export interface SubscriptionMigrationAuditRecord {
  businessId: Types.ObjectId;
  version: string;
  action: "trial_initialized" | "subscription_preserved";
  selectedModules: string[];
  migratedAt: Date;
}

const SubscriptionMigrationAuditSchema = new Schema<SubscriptionMigrationAuditRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true },
  version: { type: String, required: true },
  action: { type: String, enum: ["trial_initialized", "subscription_preserved"], required: true },
  selectedModules: { type: [String], default: [] },
  migratedAt: { type: Date, required: true },
}, { timestamps: false, collection: "subscriptionmigrationaudits" });

SubscriptionMigrationAuditSchema.index({ businessId: 1, version: 1 }, { unique: true });

export const SubscriptionMigrationAudit =
  (mongoose.models.SubscriptionMigrationAudit as mongoose.Model<SubscriptionMigrationAuditRecord> | undefined)
  ?? mongoose.model<SubscriptionMigrationAuditRecord>("SubscriptionMigrationAudit", SubscriptionMigrationAuditSchema);

export interface SubscriptionMigrationRunRecord {
  version: string;
  status: "running" | "complete";
  migratedBusinesses: number;
  completedAt?: Date;
}

const SubscriptionMigrationRunSchema = new Schema<SubscriptionMigrationRunRecord>({
  version: { type: String, required: true, unique: true },
  status: { type: String, enum: ["running", "complete"], required: true },
  migratedBusinesses: { type: Number, required: true, default: 0 },
  completedAt: Date,
}, { timestamps: true, collection: "subscriptionmigrationruns" });

export const SubscriptionMigrationRun =
  (mongoose.models.SubscriptionMigrationRun as mongoose.Model<SubscriptionMigrationRunRecord> | undefined)
  ?? mongoose.model<SubscriptionMigrationRunRecord>("SubscriptionMigrationRun", SubscriptionMigrationRunSchema);
