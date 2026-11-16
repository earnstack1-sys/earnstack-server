import mongoose, { Schema, Types } from "mongoose";

export interface BusinessIntelligenceConversationRecord {
  businessId: Types.ObjectId;
  userId: Types.ObjectId;
  title: string;
  status: "active" | "archived";
  createdAt: Date;
  updatedAt: Date;
}

const BusinessIntelligenceConversationSchema = new Schema<BusinessIntelligenceConversationRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  title: { type: String, required: true, trim: true, maxlength: 120 },
  status: { type: String, enum: ["active", "archived"], default: "active" },
}, { timestamps: true, collection: "businessintelligenceconversations" });

BusinessIntelligenceConversationSchema.index({ businessId: 1, userId: 1, updatedAt: -1 });

export const BusinessIntelligenceConversation =
  (mongoose.models.BusinessIntelligenceConversation as mongoose.Model<BusinessIntelligenceConversationRecord> | undefined)
  ?? mongoose.model<BusinessIntelligenceConversationRecord>("BusinessIntelligenceConversation", BusinessIntelligenceConversationSchema);
