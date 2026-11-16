import mongoose, { Schema, model, Types } from "mongoose";

export interface FinancialAccountRecord {
  _id: Types.ObjectId;
  businessId: Types.ObjectId;
  name: string;
  type:
    | "cash"
    | "bank"
    | "mobile_money"
    | "payment_gateway"
    | "wallet"
    | "other";
  providerName?: string;
  identifierLast4?: string;
  currency: string;
  chartAccountId: Types.ObjectId;
  version: number;
  openingBalancePosted: boolean;
  status: "active" | "archived";
  notes?: string;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}
const FinancialAccountSchema = new Schema<FinancialAccountRecord>(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      ref: "Business",
      required: true,
    },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    type: {
      type: String,
      enum: [
        "cash",
        "bank",
        "mobile_money",
        "payment_gateway",
        "wallet",
        "other",
      ],
      required: true,
    },
    providerName: { type: String, trim: true, maxlength: 120 },
    identifierLast4: { type: String, trim: true, maxlength: 4 },
    currency: {
      type: String,
      required: true,
      uppercase: true,
      minlength: 3,
      maxlength: 3,
    },
    chartAccountId: {
      type: Schema.Types.ObjectId,
      ref: "ChartOfAccount",
      required: true,
    },
    version: { type: Number, default: 0, min: 0 },
    openingBalancePosted: { type: Boolean, default: false },
    status: { type: String, enum: ["active", "archived"], default: "active" },
    notes: { type: String, trim: true, maxlength: 1000 },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true, collection: "financialaccounts" },
);
FinancialAccountSchema.index({ businessId: 1, name: 1 }, { unique: true });
FinancialAccountSchema.index({ businessId: 1, status: 1, type: 1 });
export const FinancialAccount =
  (mongoose.models.FinancialAccount as
    | mongoose.Model<FinancialAccountRecord>
    | undefined) ??
  model<FinancialAccountRecord>("FinancialAccount", FinancialAccountSchema);
