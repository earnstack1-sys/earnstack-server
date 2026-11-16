import mongoose, { Schema, model, Types } from "mongoose";

export interface JournalLine {
  accountId: Types.ObjectId;
  financialAccountId?: Types.ObjectId;
  debit: number;
  credit: number;
  currency: string;
  memo?: string;
}
export interface JournalEntryRecord {
  _id: Types.ObjectId;
  businessId: Types.ObjectId;
  reference: string;
  transactionDate: Date;
  description: string;
  sourceModule: string;
  sourceRecord?: string;
  currency: string;
  status: "draft" | "posted";
  lines: JournalLine[];
  reversalOf?: Types.ObjectId;
  reversedBy?: Types.ObjectId;
  idempotencyHash?: string;
  createdBy: Types.ObjectId;
  postedBy?: Types.ObjectId;
  postedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}
const LineSchema = new Schema<JournalLine>(
  {
    accountId: {
      type: Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      required: true,
    },
    financialAccountId: {
      type: Schema.Types.ObjectId,
      ref: "FinancialAccount",
    },
    debit: { type: Number, required: true, min: 0 },
    credit: { type: Number, required: true, min: 0 },
    currency: {
      type: String,
      required: true,
      uppercase: true,
      minlength: 3,
      maxlength: 3,
    },
    memo: { type: String, trim: true, maxlength: 300 },
  },
  { _id: false },
);
const JournalEntrySchema = new Schema<JournalEntryRecord>(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      ref: "Business",
      required: true,
    },
    reference: { type: String, required: true, maxlength: 40 },
    transactionDate: { type: Date, required: true },
    description: { type: String, required: true, trim: true, maxlength: 500 },
    sourceModule: { type: String, required: true, maxlength: 60 },
    sourceRecord: { type: String, maxlength: 100 },
    currency: {
      type: String,
      required: true,
      uppercase: true,
      minlength: 3,
      maxlength: 3,
    },
    status: {
      type: String,
      enum: ["draft", "posted"],
      default: "draft",
      index: true,
    },
    lines: {
      type: [LineSchema],
      required: true,
      validate: {
        validator: (v: JournalLine[]) => v.length >= 2,
        message: "A journal entry needs at least two lines",
      },
    },
    reversalOf: { type: Schema.Types.ObjectId, ref: "JournalEntry" },
    reversedBy: { type: Schema.Types.ObjectId, ref: "JournalEntry" },
    idempotencyHash: { type: String, select: false },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    postedBy: { type: Schema.Types.ObjectId, ref: "User" },
    postedAt: Date,
  },
  { timestamps: true, collection: "journalentries" },
);
JournalEntrySchema.index({ businessId: 1, reference: 1 }, { unique: true });
JournalEntrySchema.index(
  { businessId: 1, idempotencyHash: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyHash: { $type: "string" } },
  },
);
JournalEntrySchema.index(
  { businessId: 1, sourceModule: 1, sourceRecord: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: "posted",
      sourceRecord: { $type: "string" },
    },
  },
);
JournalEntrySchema.index({ businessId: 1, transactionDate: -1 });
export const JournalEntry =
  (mongoose.models.JournalEntry as
    | mongoose.Model<JournalEntryRecord>
    | undefined) ??
  model<JournalEntryRecord>("JournalEntry", JournalEntrySchema);
