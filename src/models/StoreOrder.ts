import mongoose, { Schema, Types, model } from "mongoose";

export type StoreOrderStatus =
  | "pending" | "confirmed" | "processing" | "ready_for_pickup"
  | "shipped" | "completed" | "cancelled" | "refunded";

export interface StoreOrderRecord {
  _id: Types.ObjectId;
  businessId: Types.ObjectId;
  storeId: Types.ObjectId;
  customerId?: Types.ObjectId;
  orderNumber: string;
  status: StoreOrderStatus;
  paymentStatus: "pending" | "paid" | "refunded";
  paymentMethod: "cash_on_delivery" | "bank_transfer" | "pickup";
  currency: string;
  customer: { name: string; email: string; phone: string };
  delivery: { method: "pickup" | "local" | "nationwide"; address: string; city: string; state: string; instructions: string };
  items: Array<{ productId: Types.ObjectId; variantId?: Types.ObjectId; name: string; sku: string; image: string; quantity: number; unitPrice: number; taxRate: number; lineTotal: number; inventoryMode: "inventory" | "manual" | "none"; warehouseId?: Types.ObjectId; unitCost: number }>;
  subtotal: number;
  discountTotal: number;
  deliveryFee: number;
  taxTotal: number;
  total: number;
  couponCode?: string;
  customerNote: string;
  cancellationReason?: string;
  inventoryDeducted: boolean;
  inventoryRestocked: boolean;
  idempotencyHash: string;
  requestHash: string;
  createdAt: Date;
  updatedAt: Date;
}

const OrderItemSchema = new Schema({
  productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
  variantId: { type: Schema.Types.ObjectId },
  name: { type: String, required: true, maxlength: 180 },
  sku: { type: String, required: true, maxlength: 80 },
  image: { type: String, maxlength: 2000, default: "" },
  quantity: { type: Number, required: true, min: 0.0001 },
  unitPrice: { type: Number, required: true, min: 0 },
  taxRate: { type: Number, required: true, min: 0, max: 100 },
  lineTotal: { type: Number, required: true, min: 0 },
  inventoryMode: { type: String, enum: ["inventory", "manual", "none"], default: "none" },
  warehouseId: { type: Schema.Types.ObjectId, ref: "Warehouse" },
  unitCost: { type: Number, min: 0, default: 0 },
}, { _id: false });

const StoreOrderSchema = new Schema<StoreOrderRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true },
  storeId: { type: Schema.Types.ObjectId, ref: "Store", required: true },
  customerId: { type: Schema.Types.ObjectId, ref: "User" },
  orderNumber: { type: String, required: true, maxlength: 40 },
  status: { type: String, enum: ["pending", "confirmed", "processing", "ready_for_pickup", "shipped", "completed", "cancelled", "refunded"], default: "pending" },
  paymentStatus: { type: String, enum: ["pending", "paid", "refunded"], default: "pending" },
  paymentMethod: { type: String, enum: ["cash_on_delivery", "bank_transfer", "pickup"], required: true },
  currency: { type: String, required: true, maxlength: 3 },
  customer: {
    name: { type: String, required: true, maxlength: 160 },
    email: { type: String, required: true, maxlength: 254 },
    phone: { type: String, required: true, maxlength: 50 },
  },
  delivery: {
    method: { type: String, enum: ["pickup", "local", "nationwide"], required: true },
    address: { type: String, maxlength: 500, default: "" },
    city: { type: String, maxlength: 120, default: "" },
    state: { type: String, maxlength: 120, default: "" },
    instructions: { type: String, maxlength: 500, default: "" },
  },
  items: { type: [OrderItemSchema], required: true },
  subtotal: { type: Number, required: true, min: 0 },
  discountTotal: { type: Number, required: true, min: 0, default: 0 },
  deliveryFee: { type: Number, required: true, min: 0, default: 0 },
  taxTotal: { type: Number, required: true, min: 0, default: 0 },
  total: { type: Number, required: true, min: 0 },
  couponCode: { type: String, maxlength: 40 },
  customerNote: { type: String, maxlength: 1000, default: "" },
  cancellationReason: { type: String, maxlength: 300 },
  inventoryDeducted: { type: Boolean, default: false },
  inventoryRestocked: { type: Boolean, default: false },
  idempotencyHash: { type: String, required: true, select: false },
  requestHash: { type: String, required: true, select: false },
}, { timestamps: true, collection: "storeorders" });

StoreOrderSchema.index({ businessId: 1, orderNumber: 1 }, { unique: true });
StoreOrderSchema.index({ businessId: 1, createdAt: -1 });
StoreOrderSchema.index({ businessId: 1, status: 1, createdAt: -1 });
StoreOrderSchema.index({ businessId: 1, idempotencyHash: 1 }, { unique: true });
StoreOrderSchema.index({ storeId: 1, "customer.email": 1, createdAt: -1 });

export const StoreOrder = (mongoose.models.StoreOrder as mongoose.Model<StoreOrderRecord> | undefined)
  ?? model<StoreOrderRecord>("StoreOrder", StoreOrderSchema);
