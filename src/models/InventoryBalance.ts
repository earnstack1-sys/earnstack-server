import mongoose, { Schema, model, Types } from "mongoose";

export interface InventoryBalanceRecord { _id: Types.ObjectId; businessId: Types.ObjectId; productId: Types.ObjectId; variantId?: Types.ObjectId | null; warehouseId: Types.ObjectId; quantityOnHand: number; averageCost: number; inventoryValue: number; version: number; operationJournal: Array<{ operationId: string; quantityBefore: number; quantityAfter: number; unitCost: number; totalValue: number; negativeStockOverride: boolean; createdAt: Date }>; updatedAt: Date }
const InventoryBalanceSchema = new Schema<InventoryBalanceRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true },
  productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
  variantId: { type: Schema.Types.ObjectId, default: null },
  warehouseId: { type: Schema.Types.ObjectId, ref: "Warehouse", required: true },
  quantityOnHand: { type: Number, default: 0 },
  averageCost: { type: Number, min: 0, default: 0 },
  inventoryValue: { type: Number, min: 0, default: 0 },
  version: { type: Number, default: 0, min: 0 },
  operationJournal: { type: [new Schema({ operationId: String, quantityBefore: Number, quantityAfter: Number, unitCost: Number, totalValue: Number, negativeStockOverride: Boolean, createdAt: Date }, { _id: false })], default: [] },
}, { timestamps: true, collection: "inventorybalances" });
InventoryBalanceSchema.index({ businessId: 1, productId: 1, variantId: 1, warehouseId: 1 }, { unique: true });
InventoryBalanceSchema.index({ businessId: 1, warehouseId: 1, quantityOnHand: 1 });
export const InventoryBalance = (mongoose.models.InventoryBalance as mongoose.Model<InventoryBalanceRecord> | undefined) ?? model<InventoryBalanceRecord>("InventoryBalance", InventoryBalanceSchema);
