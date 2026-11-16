import mongoose, { Schema, Types, model } from "mongoose";

export interface InvoiceSequenceRecord {
  businessId: Types.ObjectId;
  prefix: string;
  includeYear: boolean;
  padding: number;
  nextValue: number;
  createdAt: Date;
  updatedAt: Date;
}

const InvoiceSequenceSchema = new Schema<InvoiceSequenceRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true, unique: true },
  prefix: { type: String, trim: true, uppercase: true, minlength: 1, maxlength: 20, default: "INV" },
  includeYear: { type: Boolean, default: true },
  padding: { type: Number, min: 1, max: 12, default: 4 },
  nextValue: { type: Number, min: 1, default: 1 },
}, { timestamps: true, collection: "invoicesequences" });

export const InvoiceSequence = (mongoose.models.InvoiceSequence as mongoose.Model<InvoiceSequenceRecord> | undefined) ?? model<InvoiceSequenceRecord>("InvoiceSequence", InvoiceSequenceSchema);
