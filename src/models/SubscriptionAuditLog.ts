import mongoose, { Schema, Types } from "mongoose";

export interface SubscriptionAuditLogRecord {
  businessId: Types.ObjectId;
  userId?: Types.ObjectId;
  eventType: string;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

const SubscriptionAuditLogSchema = new Schema<SubscriptionAuditLogRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: "User" },
  eventType: { type: String, required: true, maxlength: 100 },
  metadata: { type: Schema.Types.Mixed, default: {} },
}, { timestamps: { createdAt: true, updatedAt: false }, collection: "subscriptionauditlogs" });

SubscriptionAuditLogSchema.index({ businessId: 1, createdAt: -1 });
export const SubscriptionAuditLog =
  (mongoose.models.SubscriptionAuditLog as mongoose.Model<SubscriptionAuditLogRecord> | undefined)
  ?? mongoose.model<SubscriptionAuditLogRecord>("SubscriptionAuditLog", SubscriptionAuditLogSchema);
