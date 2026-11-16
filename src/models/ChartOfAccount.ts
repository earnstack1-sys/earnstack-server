import mongoose, { Schema, model, Types } from "mongoose";

export type AccountType = "asset" | "liability" | "equity" | "revenue" | "cost_of_goods_sold" | "expense" | "other_income" | "other_expense";
export interface ChartOfAccountRecord { _id: Types.ObjectId; businessId: Types.ObjectId; code: string; name: string; type: AccountType; description?: string; parentId?: Types.ObjectId; isSystem: boolean; status: "active" | "archived"; createdBy: Types.ObjectId; createdAt: Date; updatedAt: Date }
const ChartOfAccountSchema = new Schema<ChartOfAccountRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true },
  code: { type: String, required: true, trim: true, uppercase: true, maxlength: 20 },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  type: { type: String, enum: ["asset", "liability", "equity", "revenue", "cost_of_goods_sold", "expense", "other_income", "other_expense"], required: true },
  description: { type: String, trim: true, maxlength: 500 },
  parentId: { type: Schema.Types.ObjectId, ref: "ChartOfAccount" },
  isSystem: { type: Boolean, default: false },
  status: { type: String, enum: ["active", "archived"], default: "active" },
  createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
}, { timestamps: true, collection: "chartofaccounts" });
ChartOfAccountSchema.index({ businessId: 1, code: 1 }, { unique: true });
ChartOfAccountSchema.index({ businessId: 1, type: 1, status: 1 });
export const ChartOfAccount = (mongoose.models.ChartOfAccount as mongoose.Model<ChartOfAccountRecord> | undefined) ?? model<ChartOfAccountRecord>("ChartOfAccount", ChartOfAccountSchema);
