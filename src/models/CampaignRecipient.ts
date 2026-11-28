import mongoose, { Schema, Types } from "mongoose";

export type CampaignRecipientStatus = "pending" | "sending" | "sent" | "delivered" | "failed" | "skipped" | "bounced" | "complaint";
export interface ICampaignRecipient {
  _id: Types.ObjectId; businessId: Types.ObjectId; campaignId: Types.ObjectId; customerId: Types.ObjectId;
  nameSnapshot: string; emailSnapshot?: string; phoneSnapshot?: string; status: CampaignRecipientStatus; providerMessageId?: string;
  errorCode?: string; sentAt?: Date; deliveredAt?: Date; createdAt: Date; updatedAt: Date;
}
const CampaignRecipientSchema = new Schema<ICampaignRecipient>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true }, campaignId: { type: Schema.Types.ObjectId, ref: "Campaign", required: true },
  customerId: { type: Schema.Types.ObjectId, ref: "User", required: true }, nameSnapshot: { type: String, required: true }, emailSnapshot: { type: String, lowercase: true }, phoneSnapshot: { type: String },
  status: { type: String, enum: ["pending","sending","sent","delivered","failed","skipped","bounced","complaint"], default: "pending", index: true },
  providerMessageId: { type: String, index: true }, errorCode: { type: String, maxlength: 80 }, sentAt: Date, deliveredAt: Date,
}, { timestamps: true, collection: "campaignrecipients" });
CampaignRecipientSchema.index({ campaignId: 1, customerId: 1 }, { unique: true });
CampaignRecipientSchema.index({ businessId: 1, status: 1, createdAt: -1 });
export const CampaignRecipient = (mongoose.models.CampaignRecipient as mongoose.Model<ICampaignRecipient> | undefined) ?? mongoose.model<ICampaignRecipient>("CampaignRecipient", CampaignRecipientSchema);
