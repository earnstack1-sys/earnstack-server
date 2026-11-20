import mongoose, { Schema, Types } from "mongoose";

export interface SavedInvoiceItemRecord {
  businessId: Types.ObjectId;
  name: string;
  description: string;
  unit: string;
  unitPrice: number;
  taxRate: number;
  taxName: string;
  discountType: "amount" | "percent";
  discountValue: number;
  taxInclusive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const SavedInvoiceItemSchema = new Schema<SavedInvoiceItemRecord>({
  businessId: { type: Schema.Types.ObjectId, required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 160 },
  description: { type: String, trim: true, maxlength: 1000, default: "" },
  unit: { type: String, trim: true, maxlength: 40, default: "unit" },
  unitPrice: { type: Number, required: true, min: 0 },
  taxRate: { type: Number, min: 0, max: 100, default: 0 },
  taxName: { type: String, trim: true, maxlength: 80, default: "" },
  discountType: { type: String, enum: ["amount", "percent"], default: "amount" },
  discountValue: { type: Number, min: 0, default: 0 },
  taxInclusive: { type: Boolean, default: false },
}, { timestamps: true, collection: "savedinvoiceitems" });

SavedInvoiceItemSchema.index({ businessId: 1, createdAt: -1 });

export const SavedInvoiceItem = (mongoose.models.SavedInvoiceItem as mongoose.Model<SavedInvoiceItemRecord> | undefined)
  ?? mongoose.model<SavedInvoiceItemRecord>("SavedInvoiceItem", SavedInvoiceItemSchema);
