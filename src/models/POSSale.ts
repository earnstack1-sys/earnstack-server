import mongoose, { Schema, Types, model } from "mongoose";

export interface POSSaleRecord {
  _id: Types.ObjectId; businessId: Types.ObjectId; saleNumber: string; idempotencyKey: string;
  customerId?: Types.ObjectId; customerSnapshot?: { name: string; email?: string; phone?: string };
  items: Array<{ productId: Types.ObjectId; variantId?: Types.ObjectId; variantName?: string; name: string; sku: string; quantity: number; unitPrice: number; taxRate: number; discount: number; lineTotal: number }>;
  subtotal: number; discount: number; tax: number; total: number; amountPaid: number; balance: number; changeDue: number;
  paymentMethod: string; paymentReference?: string; cashierId: Types.ObjectId; status: "completed" | "partially_paid" | "unpaid" | "voided"; voidedAt?: Date; voidedBy?: Types.ObjectId; voidReason?: string;
  createdAt: Date; updatedAt: Date;
}

const POSSaleSchema = new Schema<POSSaleRecord>({
  businessId: { type: Schema.Types.ObjectId, required: true, index: true }, saleNumber: { type: String, required: true },
  idempotencyKey: { type: String, required: true }, customerId: { type: Schema.Types.ObjectId, ref: "User" }, customerSnapshot: Schema.Types.Mixed,
  items: [{ productId: { type: Schema.Types.ObjectId, ref: "Product", required: true }, variantId: { type: Schema.Types.ObjectId }, variantName: String, name: { type: String, required: true }, sku: String, quantity: { type: Number, min: 0.001, required: true }, unitPrice: { type: Number, min: 0, required: true }, taxRate: { type: Number, min: 0, max: 100, required: true }, discount: { type: Number, min: 0, default: 0 }, lineTotal: { type: Number, min: 0, required: true } }],
  subtotal: { type: Number, min: 0, required: true }, discount: { type: Number, min: 0, required: true }, tax: { type: Number, min: 0, required: true }, total: { type: Number, min: 0, required: true }, amountPaid: { type: Number, min: 0, required: true }, balance: { type: Number, min: 0, required: true }, changeDue: { type: Number, min: 0, default: 0 },
  paymentMethod: { type: String, enum: ["cash", "bank_transfer", "card", "pos_terminal", "ussd", "mobile_money", "other"], required: true }, paymentReference: { type: String, trim: true, maxlength: 120 }, cashierId: { type: Schema.Types.ObjectId, ref: "User", required: true }, status: { type: String, enum: ["completed", "partially_paid", "unpaid", "voided"], required: true }, voidedAt: Date, voidedBy: { type: Schema.Types.ObjectId, ref: "User" }, voidReason: { type: String, trim: true, maxlength: 500 },
}, { timestamps: true, collection: "pos_sales" });
POSSaleSchema.index({ businessId: 1, idempotencyKey: 1 }, { unique: true });
POSSaleSchema.index({ businessId: 1, createdAt: -1 });
export const POSSale = (mongoose.models.POSSale as mongoose.Model<POSSaleRecord> | undefined) ?? model<POSSaleRecord>("POSSale", POSSaleSchema);
