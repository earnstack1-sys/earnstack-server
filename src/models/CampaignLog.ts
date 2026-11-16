import mongoose, { Schema, Types } from "mongoose";

export interface ICampaignLog {
  campaignId: Types.ObjectId;
  email: string;
  messageId: string;
  status: "sent" | "delivered" | "bounced" | "complaint";
}

const CampaignLogSchema = new Schema<ICampaignLog>(
  {
    campaignId: {
      type: Schema.Types.ObjectId,
      ref: "Campaign",
      required: true,
      index: true,
    },
    email: { type: String, required: true, index: true },
    messageId: { type: String, required: true, index: true },
    status: {
      type: String,
      enum: ["sent", "delivered", "bounced", "complaint"],
      default: "sent",
    },
  },
  { timestamps: true },
);

export const CampaignLog = (mongoose.models.CampaignLog as mongoose.Model<ICampaignLog> | undefined) ?? mongoose.model<ICampaignLog>("CampaignLog", CampaignLogSchema);
