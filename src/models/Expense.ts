import mongoose, { Schema, model, Types } from "mongoose";

export interface ExpenseRecord { _id: Types.ObjectId; businessId: Types.ObjectId; reference: string; title: string; description?: string; categoryId: Types.ObjectId; subcategory?: string; amount: number; taxAmount: number; paidTotal: number; currency: string; expenseDate: Date; dueDate?: Date; payee?: string; accountId?: Types.ObjectId; status: "draft" | "pending_approval" | "approved" | "rejected" | "cancelled"; approvalNote?: string; notes?: string; tags: string[]; attachments: Array<{ storageKey: string; fileName: string; mimeType: string; size: number }>; responsibleUserId?: Types.ObjectId; idempotencyHash: string; requestHash: string; createdBy: Types.ObjectId; approvedBy?: Types.ObjectId; approvedAt?: Date; createdAt: Date; updatedAt: Date }
const AttachmentSchema = new Schema({ storageKey: { type: String, required: true, maxlength: 300 }, fileName: { type: String, required: true, maxlength: 200 }, mimeType: { type: String, enum: ["application/pdf", "image/jpeg", "image/png"], required: true }, size: { type: Number, required: true, min: 1, max: 10 * 1024 * 1024 } }, { _id: false });
const ExpenseSchema = new Schema<ExpenseRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true }, reference: { type: String, required: true, maxlength: 40 },
  idempotencyHash: { type: String, required: true, select: false }, requestHash: { type: String, required: true, select: false },
  title: { type: String, required: true, trim: true, maxlength: 180 }, description: { type: String, trim: true, maxlength: 2000 },
  categoryId: { type: Schema.Types.ObjectId, ref: "FinancialCategory", required: true }, subcategory: { type: String, trim: true, maxlength: 100 },
  amount: { type: Number, required: true, min: 0.01 }, taxAmount: { type: Number, default: 0, min: 0 }, paidTotal: { type: Number, default: 0, min: 0 }, currency: { type: String, required: true, uppercase: true, minlength: 3, maxlength: 3 },
  expenseDate: { type: Date, required: true }, dueDate: Date, payee: { type: String, trim: true, maxlength: 180 }, accountId: { type: Schema.Types.ObjectId, ref: "FinancialAccount" },
  status: { type: String, enum: ["draft", "pending_approval", "approved", "rejected", "cancelled"], default: "draft", index: true }, approvalNote: { type: String, trim: true, maxlength: 1000 }, notes: { type: String, trim: true, maxlength: 2000 }, tags: { type: [String], default: [] }, attachments: { type: [AttachmentSchema], default: [] },
  responsibleUserId: { type: Schema.Types.ObjectId, ref: "User" }, createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true }, approvedBy: { type: Schema.Types.ObjectId, ref: "User" }, approvedAt: Date,
}, { timestamps: true, collection: "expenses" });
ExpenseSchema.index({ businessId: 1, reference: 1 }, { unique: true });
ExpenseSchema.index({ businessId: 1, idempotencyHash: 1 }, { unique: true });
ExpenseSchema.index({ businessId: 1, status: 1, expenseDate: -1 });
ExpenseSchema.index({ businessId: 1, categoryId: 1, expenseDate: -1 });
export const Expense = (mongoose.models.Expense as mongoose.Model<ExpenseRecord> | undefined) ?? model<ExpenseRecord>("Expense", ExpenseSchema);
