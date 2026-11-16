import mongoose, { Schema, model, Types } from "mongoose";

export interface WarehouseRecord { _id: Types.ObjectId; businessId: Types.ObjectId; name: string; code: string; address?: string; contactPerson?: string; phone?: string; description?: string; isDefault: boolean; status: "active" | "archived"; createdBy?: Types.ObjectId; createdAt: Date; updatedAt: Date }
const WarehouseSchema = new Schema<WarehouseRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true },
  name: { type: String, trim: true, required: true, maxlength: 120 },
  code: { type: String, trim: true, uppercase: true, required: true, maxlength: 32 },
  address: { type: String, trim: true, maxlength: 500 },
  contactPerson: { type: String, trim: true, maxlength: 120 },
  phone: { type: String, trim: true, maxlength: 50 },
  description: { type: String, trim: true, maxlength: 500 },
  isDefault: { type: Boolean, default: false },
  status: { type: String, enum: ["active", "archived"], default: "active", index: true },
  createdBy: { type: Schema.Types.ObjectId, ref: "User" },
}, { timestamps: true, collection: "warehouses" });
WarehouseSchema.index({ businessId: 1, code: 1 }, { unique: true });
WarehouseSchema.index({ businessId: 1, isDefault: 1 }, { unique: true, partialFilterExpression: { isDefault: true } });
export const Warehouse = (mongoose.models.Warehouse as mongoose.Model<WarehouseRecord> | undefined) ?? model<WarehouseRecord>("Warehouse", WarehouseSchema);
