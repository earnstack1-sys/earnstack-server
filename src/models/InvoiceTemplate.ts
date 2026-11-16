import mongoose, { Schema, Types, model } from "mongoose";

export interface SavedInvoiceTemplate {
  businessId: Types.ObjectId;
  name: string;
  category: string;
  baseTemplateId: string;
  designConfiguration: Record<string, unknown>;
  isDefault: boolean;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const InvoiceTemplateSchema = new Schema<SavedInvoiceTemplate>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true, index: true },
  name: { type: String, trim: true, required: true, maxlength: 100 },
  category: { type: String, trim: true, required: true, maxlength: 80 },
  baseTemplateId: { type: String, required: true, maxlength: 80 },
  designConfiguration: { type: new Schema({}, { _id: false, strict: false }), required: true },
  isDefault: { type: Boolean, default: false },
  createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
}, { timestamps: true, collection: "invoicetemplates" });

InvoiceTemplateSchema.index({ businessId: 1, name: 1 }, { unique: true });

export const InvoiceTemplate = (mongoose.models.InvoiceTemplate as mongoose.Model<SavedInvoiceTemplate> | undefined) ?? model<SavedInvoiceTemplate>("InvoiceTemplate", InvoiceTemplateSchema);
