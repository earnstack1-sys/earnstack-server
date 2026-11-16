import mongoose, { Schema, Types } from "mongoose";

export type BusinessIntelligenceAuditEvent =
  | "permission_granted"
  | "permission_revoked"
  | "conversation_created"
  | "conversation_deleted"
  | "analysis_requested"
  | "analysis_completed"
  | "analysis_failed"
  | "message_feedback";

export interface BusinessIntelligenceAuditLogRecord {
  businessId: Types.ObjectId;
  userId: Types.ObjectId;
  eventType: BusinessIntelligenceAuditEvent;
  metadata?: Record<string, unknown>;
  createdAt: Date;
}

const BusinessIntelligenceAuditLogSchema = new Schema<BusinessIntelligenceAuditLogRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  eventType: { type: String, required: true, maxlength: 60 },
  metadata: { type: Schema.Types.Mixed, default: {} },
}, { timestamps: { createdAt: true, updatedAt: false }, collection: "businessintelligenceauditlogs" });

BusinessIntelligenceAuditLogSchema.index({ businessId: 1, createdAt: -1 });
BusinessIntelligenceAuditLogSchema.index({ userId: 1, createdAt: -1 });

export const BusinessIntelligenceAuditLog =
  (mongoose.models.BusinessIntelligenceAuditLog as mongoose.Model<BusinessIntelligenceAuditLogRecord> | undefined)
  ?? mongoose.model<BusinessIntelligenceAuditLogRecord>("BusinessIntelligenceAuditLog", BusinessIntelligenceAuditLogSchema);
