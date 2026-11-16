import mongoose, { Schema, Types, model } from "mongoose";

export interface InvoiceAuditRecord {
  invoiceId: Types.ObjectId;
  businessId: Types.ObjectId;
  actorId?: Types.ObjectId;
  action: string;
  details?: Record<string, unknown>;
  createdAt: Date;
}

const InvoiceAuditSchema = new Schema<InvoiceAuditRecord>({
  invoiceId: { type: Schema.Types.ObjectId, ref: "Invoice", required: true, index: true },
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true, index: true },
  actorId: { type: Schema.Types.ObjectId, ref: "User" },
  action: { type: String, required: true, maxlength: 80 },
  details: { type: new Schema({}, { _id: false, strict: false }) },
}, { timestamps: { createdAt: true, updatedAt: false }, collection: "invoiceaudits" });

InvoiceAuditSchema.index({ businessId: 1, createdAt: -1 });

export const InvoiceAudit = (mongoose.models.InvoiceAudit as mongoose.Model<InvoiceAuditRecord> | undefined) ?? model<InvoiceAuditRecord>("InvoiceAudit", InvoiceAuditSchema);
