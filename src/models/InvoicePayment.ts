import mongoose, { Schema, Types, model } from "mongoose";

export interface InvoicePaymentRecord {
  _id: Types.ObjectId;
  invoiceId: Types.ObjectId;
  paymentTransactionId?: Types.ObjectId;
  businessId: Types.ObjectId;
  amount: number;
  currency: string;
  method: "bank_transfer" | "cash" | "card" | "mobile_money" | "online" | "other";
  reference?: string;
  note?: string;
  paidAt: Date;
  recordedBy: Types.ObjectId;
  idempotencyHash: string;
  status: "recorded" | "reversed";
  reversedAt?: Date;
  reversedBy?: Types.ObjectId;
  reversalReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const InvoicePaymentSchema = new Schema<InvoicePaymentRecord>({
  invoiceId: { type: Schema.Types.ObjectId, ref: "Invoice", required: true, index: true },
  paymentTransactionId: { type: Schema.Types.ObjectId, ref: "PaymentTransaction", index: true },
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true, index: true },
  amount: { type: Number, required: true, min: 0.01 },
  currency: { type: String, required: true, uppercase: true, minlength: 3, maxlength: 3 },
  method: { type: String, enum: ["bank_transfer", "cash", "card", "mobile_money", "online", "other"], required: true },
  reference: { type: String, trim: true, maxlength: 200 },
  note: { type: String, trim: true, maxlength: 1000 },
  paidAt: { type: Date, required: true },
  recordedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  idempotencyHash: { type: String, required: true, unique: true, select: false },
  status: { type: String, enum: ["recorded", "reversed"], default: "recorded", index: true },
  reversedAt: Date,
  reversedBy: { type: Schema.Types.ObjectId, ref: "User" },
  reversalReason: { type: String, maxlength: 1000 },
}, { timestamps: true, collection: "invoicepayments" });

InvoicePaymentSchema.index({ businessId: 1, paidAt: -1 });

export const InvoicePayment = (mongoose.models.InvoicePayment as mongoose.Model<InvoicePaymentRecord> | undefined) ?? model<InvoicePaymentRecord>("InvoicePayment", InvoicePaymentSchema);
