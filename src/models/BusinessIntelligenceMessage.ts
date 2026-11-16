import mongoose, { Schema, Types } from "mongoose";

export interface BusinessIntelligenceSource {
  module: string;
  label: string;
  period?: string;
  recordsAnalyzed?: number;
}
export interface BusinessIntelligenceMessageRecord {
  businessId: Types.ObjectId;
  userId: Types.ObjectId;
  conversationId: Types.ObjectId;
  role: "user" | "assistant";
  content: string;
  keyPoints?: string[];
  recommendations?: string[];
  limitations?: string[];
  sources?: BusinessIntelligenceSource[];
  inputTokens?: number;
  outputTokens?: number;
  feedback?: "helpful" | "not_helpful";
  createdAt: Date;
}

const SourceSchema = new Schema<BusinessIntelligenceSource>({
  module: { type: String, required: true, maxlength: 60 },
  label: { type: String, required: true, maxlength: 160 },
  period: { type: String, maxlength: 80 },
  recordsAnalyzed: { type: Number, min: 0 },
}, { _id: false });

const BusinessIntelligenceMessageSchema = new Schema<BusinessIntelligenceMessageRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  conversationId: { type: Schema.Types.ObjectId, ref: "BusinessIntelligenceConversation", required: true },
  role: { type: String, enum: ["user", "assistant"], required: true },
  content: { type: String, required: true, maxlength: 8000 },
  keyPoints: { type: [String], default: undefined },
  recommendations: { type: [String], default: undefined },
  limitations: { type: [String], default: undefined },
  sources: { type: [SourceSchema], default: undefined },
  inputTokens: { type: Number, min: 0 },
  outputTokens: { type: Number, min: 0 },
  feedback: { type: String, enum: ["helpful", "not_helpful"] },
}, { timestamps: { createdAt: true, updatedAt: false }, collection: "businessintelligencemessages" });

BusinessIntelligenceMessageSchema.index({ businessId: 1, conversationId: 1, createdAt: 1 });
BusinessIntelligenceMessageSchema.index({ userId: 1, conversationId: 1 });

export const BusinessIntelligenceMessage =
  (mongoose.models.BusinessIntelligenceMessage as mongoose.Model<BusinessIntelligenceMessageRecord> | undefined)
  ?? mongoose.model<BusinessIntelligenceMessageRecord>("BusinessIntelligenceMessage", BusinessIntelligenceMessageSchema);
