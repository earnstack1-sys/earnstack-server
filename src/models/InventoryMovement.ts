import mongoose, { Schema, model, Types } from "mongoose";

export type InventoryMovementType =
  | "opening_stock"
  | "stock_received"
  | "stock_issued"
  | "sale"
  | "customer_return"
  | "supplier_return"
  | "adjustment_increase"
  | "adjustment_decrease"
  | "transfer_out"
  | "transfer_in";
export interface InventoryMovementRecord {
  _id: Types.ObjectId;
  businessId: Types.ObjectId;
  productId: Types.ObjectId;
  variantId?: Types.ObjectId;
  warehouseId: Types.ObjectId;
  openingStockKey?: string;
  movementReference: string;
  movementType: InventoryMovementType;
  quantityChange: number;
  quantityBefore?: number;
  quantityAfter?: number;
  unitCost: number;
  totalValue: number;
  negativeStockOverride: boolean;
  reference?: string;
  reason: string;
  notes?: string;
  idempotencyHash: string;
  requestHash: string;
  operationStatus: "pending" | "posted" | "failed";
  createdBy: Types.ObjectId;
  createdAt: Date;
}
const InventoryMovementSchema = new Schema<InventoryMovementRecord>(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      ref: "Business",
      required: true,
    },
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    variantId: { type: Schema.Types.ObjectId },
    warehouseId: {
      type: Schema.Types.ObjectId,
      ref: "Warehouse",
      required: true,
    },
    openingStockKey: { type: String, select: false },
    movementReference: { type: String, required: true, maxlength: 100 },
    movementType: {
      type: String,
      enum: [
        "opening_stock",
        "stock_received",
        "stock_issued",
        "sale",
        "customer_return",
        "supplier_return",
        "adjustment_increase",
        "adjustment_decrease",
        "transfer_out",
        "transfer_in",
      ],
      required: true,
    },
    quantityChange: { type: Number, required: true },
    quantityBefore: Number,
    quantityAfter: Number,
    unitCost: { type: Number, required: true, min: 0 },
    totalValue: { type: Number, required: true, min: 0 },
    negativeStockOverride: { type: Boolean, default: false },
    reference: { type: String, trim: true, maxlength: 120 },
    reason: { type: String, required: true, maxlength: 160 },
    notes: { type: String, maxlength: 1000 },
    idempotencyHash: { type: String, required: true, select: false },
    requestHash: { type: String, required: true, select: false },
    operationStatus: {
      type: String,
      enum: ["pending", "posted", "failed"],
      required: true,
      default: "pending",
      index: true,
    },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: "inventorymovements",
    strict: true,
  },
);
InventoryMovementSchema.index(
  { businessId: 1, idempotencyHash: 1 },
  { unique: true },
);
InventoryMovementSchema.index({ businessId: 1, createdAt: -1 });
InventoryMovementSchema.index({ businessId: 1, productId: 1, createdAt: -1 });
InventoryMovementSchema.index({ businessId: 1, warehouseId: 1, createdAt: -1 });
InventoryMovementSchema.index({
  businessId: 1,
  movementType: 1,
  createdAt: -1,
});
InventoryMovementSchema.index(
  { businessId: 1, openingStockKey: 1 },
  {
    unique: true,
    partialFilterExpression: { openingStockKey: { $type: "string" } },
  },
);
export const InventoryMovement =
  (mongoose.models.InventoryMovement as
    | mongoose.Model<InventoryMovementRecord>
    | undefined) ??
  model<InventoryMovementRecord>("InventoryMovement", InventoryMovementSchema);
