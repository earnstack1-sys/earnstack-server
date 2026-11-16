import mongoose, { Schema, model, Types } from "mongoose";

export interface FinancialSettingsRecord { _id: Types.ObjectId; businessId: Types.ObjectId; accountingBasis: "cash" | "accrual"; baseCurrency: string; hasPostedHistory: boolean; createdAt: Date; updatedAt: Date }
const FinancialSettingsSchema = new Schema<FinancialSettingsRecord>({ businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true, unique: true }, accountingBasis: { type: String, enum: ["cash", "accrual"], default: "accrual" }, baseCurrency: { type: String, required: true, uppercase: true, minlength: 3, maxlength: 3, default: "NGN" }, hasPostedHistory: { type: Boolean, default: false } }, { timestamps: true, collection: "financialsettings" });
export const FinancialSettings = (mongoose.models.FinancialSettings as mongoose.Model<FinancialSettingsRecord> | undefined) ?? model<FinancialSettingsRecord>("FinancialSettings", FinancialSettingsSchema);
