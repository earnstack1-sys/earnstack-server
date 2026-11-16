import mongoose, { Schema, model, Types } from "mongoose";
export interface InventorySettingsRecord {
  businessId: Types.ObjectId;
  allowNegativeStock: boolean;
  defaultWarehouseId?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}
const InventorySettingsSchema = new Schema<InventorySettingsRecord>(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      ref: "Business",
      required: true,
      unique: true,
    },
    allowNegativeStock: { type: Boolean, default: false },
    defaultWarehouseId: { type: Schema.Types.ObjectId, ref: "Warehouse" },
  },
  { timestamps: true, collection: "inventorysettings" },
);
export const InventorySettings =
  (mongoose.models.InventorySettings as
    | mongoose.Model<InventorySettingsRecord>
    | undefined) ??
  model<InventorySettingsRecord>("InventorySettings", InventorySettingsSchema);
