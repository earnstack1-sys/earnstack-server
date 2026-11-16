import mongoose, { Schema, model, Types } from "mongoose";

export interface IncomeRecordData {
  _id: Types.ObjectId;
  businessId: Types.ObjectId;
  reference: string;
  title: string;
  description?: string;
  categoryId: Types.ObjectId;
  amount: number;
  currency: string;
  incomeDate: Date;
  customerName?: string;
  accountId?: Types.ObjectId;
  status: "draft" | "recognized" | "reversed";
  sourceModule: string;
  sourceRecord?: string;
  idempotencyHash: string;
  requestHash: string;
  createdBy: Types.ObjectId;
  recognizedBy?: Types.ObjectId;
  recognizedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}
const IncomeRecordSchema = new Schema<IncomeRecordData>(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      ref: "Business",
      required: true,
    },
    reference: { type: String, required: true },
    title: { type: String, required: true, trim: true, maxlength: 180 },
    description: { type: String, trim: true, maxlength: 2000 },
    categoryId: {
      type: Schema.Types.ObjectId,
      ref: "FinancialCategory",
      required: true,
    },
    amount: { type: Number, required: true, min: 0.01 },
    currency: {
      type: String,
      required: true,
      uppercase: true,
      minlength: 3,
      maxlength: 3,
    },
    incomeDate: { type: Date, required: true },
    customerName: { type: String, trim: true, maxlength: 180 },
    accountId: { type: Schema.Types.ObjectId, ref: "FinancialAccount" },
    status: {
      type: String,
      enum: ["draft", "recognized", "reversed"],
      default: "draft",
    },
    sourceModule: { type: String, default: "finance" },
    sourceRecord: String,
    idempotencyHash: { type: String, required: true, select: false },
    requestHash: { type: String, required: true, select: false },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    recognizedBy: { type: Schema.Types.ObjectId, ref: "User" },
    recognizedAt: Date,
  },
  { timestamps: true, collection: "incomerecords" },
);
IncomeRecordSchema.index({ businessId: 1, reference: 1 }, { unique: true });
IncomeRecordSchema.index({ businessId: 1, idempotencyHash: 1 }, { unique: true });
IncomeRecordSchema.index({ businessId: 1, status: 1, incomeDate: -1 });
IncomeRecordSchema.index(
  { businessId: 1, sourceModule: 1, sourceRecord: 1 },
  {
    unique: true,
    partialFilterExpression: { sourceRecord: { $type: "string" } },
  },
);
export const IncomeRecord =
  (mongoose.models.IncomeRecord as
    | mongoose.Model<IncomeRecordData>
    | undefined) ?? model<IncomeRecordData>("IncomeRecord", IncomeRecordSchema);
