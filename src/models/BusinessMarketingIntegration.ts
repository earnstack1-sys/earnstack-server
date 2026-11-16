import mongoose, { Schema, Types } from "mongoose";

export interface IBusinessMarketingIntegration {
  businessId: Types.ObjectId;
  emailProvider: "resend";
  emailApiKeyEncrypted?: string;
  emailSenderName?: string;
  emailSenderAddress?: string;
  emailReplyTo?: string;
  whatsappAccessTokenEncrypted?: string;
  whatsappPhoneNumberId?: string;
  whatsappBusinessAccountId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const BusinessMarketingIntegrationSchema = new Schema<IBusinessMarketingIntegration>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true, unique: true },
  emailProvider: { type: String, enum: ["resend"], default: "resend", required: true },
  emailApiKeyEncrypted: { type: String, select: false },
  emailSenderName: { type: String, trim: true, maxlength: 100 },
  emailSenderAddress: { type: String, trim: true, lowercase: true, maxlength: 254 },
  emailReplyTo: { type: String, trim: true, lowercase: true, maxlength: 254 },
  whatsappAccessTokenEncrypted: { type: String, select: false },
  whatsappPhoneNumberId: { type: String, trim: true, maxlength: 100 },
  whatsappBusinessAccountId: { type: String, trim: true, maxlength: 100 },
}, { timestamps: true, collection: "businessmarketingintegrations" });

export const BusinessMarketingIntegration =
  (mongoose.models.BusinessMarketingIntegration as mongoose.Model<IBusinessMarketingIntegration> | undefined)
  ?? mongoose.model<IBusinessMarketingIntegration>("BusinessMarketingIntegration", BusinessMarketingIntegrationSchema);
