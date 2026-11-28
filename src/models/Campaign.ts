import mongoose, { Schema, Types } from "mongoose";

export interface ICampaign {
  businessId: Types.ObjectId;
  subject: string;
  html: string;
  name?: string;
  description?: string;
  objective?: string;
  channel?: "email" | "whatsapp" | "sms";
  audienceSize?: number;
  idempotencyHash?: string;
  requestHash?: string;
  status: "pending" | "scheduled" | "processing" | "completed" | "failed" | "paused" | "cancelled";
  totalRecipients: number;
  sentCount: number;
  failedCount: number;
  scheduledFor?: Date;
  paused: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const CampaignSchema = new Schema<ICampaign>(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      ref: "Business",
      required: true,
      index: true,
    },
    subject: { type: String, required: true },
    html: { type: String, required: true },
    name: { type: String, trim: true, maxlength: 160 },
    description: { type: String, trim: true, maxlength: 1000 },
    objective: { type: String, trim: true, maxlength: 60 },
    channel: { type: String, enum: ["email", "whatsapp", "sms"], default: "email" },
    audienceSize: { type: Number, min: 0, default: 0 },
    idempotencyHash: { type: String, select: false },
    requestHash: { type: String, select: false },

    status: {
      type: String,
      enum: ["pending", "scheduled", "processing", "completed", "failed", "paused", "cancelled"],
      default: "pending",
    },

    totalRecipients: { type: Number, default: 0 },
    sentCount: { type: Number, default: 0 },
    failedCount: { type: Number, default: 0 },
    scheduledFor: { type: Date },
    paused: { type: Boolean, default: false },
  },
  { timestamps: true },
);
CampaignSchema.index({ businessId: 1, idempotencyHash: 1 }, { unique: true, partialFilterExpression: { idempotencyHash: { $type: "string" } } });

export const Campaign = (mongoose.models.Campaign as mongoose.Model<ICampaign> | undefined) ?? mongoose.model<ICampaign>("Campaign", CampaignSchema);
