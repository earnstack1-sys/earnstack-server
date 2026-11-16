import mongoose, { Schema, model, Types } from "mongoose";

export interface ProductRecord {
  _id: Types.ObjectId;
  businessId: Types.ObjectId;
  name: string;
  description?: string;
  sku: string;
  identifierKeys: string[];
  skuKeys: string[];
  barcode?: string;
  barcodeKeys: string[];
  categoryId?: Types.ObjectId;
  subcategory?: string;
  brand?: string;
  productType: "physical" | "service" | "digital" | "raw_material" | "consumable" | "finished_product" | "bundle";
  tags: string[];
  image?: string;
  storefront: {
    published: boolean;
    description: string;
    price?: number;
    featured: boolean;
    trackManualStock: boolean;
    availableQuantity?: number;
    images: string[];
  };
  costPrice: number;
  sellingPrice: number;
  wholesalePrice?: number;
  minimumSellingPrice?: number;
  taxRate: number;
  trackInventory: boolean;
  reorderLevel: number;
  reorderQuantity: number;
  maximumStockLevel?: number;
  defaultWarehouseId?: Types.ObjectId;
  unitOfMeasurement: string;
  variants: Array<{
    _id: Types.ObjectId; name: string; attributes: Record<string, string>; sku: string; barcode?: string;
    costPrice: number; sellingPrice: number; reorderLevel: number; status: "active" | "archived";
  }>;
  expiryTrackingEnabled: boolean;
  batchTrackingEnabled: boolean;
  serialTrackingEnabled: boolean;
  status: "active" | "archived";
  createdBy: Types.ObjectId;
  updatedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const VariantSchema = new Schema({
  name: { type: String, trim: true, required: true, maxlength: 120 },
  attributes: { type: Map, of: String, default: {} },
  sku: { type: String, trim: true, uppercase: true, required: true, maxlength: 80 },
  barcode: { type: String, trim: true, maxlength: 100 },
  costPrice: { type: Number, min: 0, required: true },
  sellingPrice: { type: Number, min: 0, required: true },
  reorderLevel: { type: Number, min: 0, default: 0 },
  status: { type: String, enum: ["active", "archived"], default: "active" },
}, { timestamps: true });

const ProductSchema = new Schema<ProductRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true },
  name: { type: String, trim: true, required: true, maxlength: 180 },
  description: { type: String, trim: true, maxlength: 5000 },
  sku: { type: String, trim: true, uppercase: true, required: true, maxlength: 80 },
  identifierKeys: { type: [String], required: true, select: false },
  skuKeys: { type: [String], required: true, select: false },
  barcode: { type: String, trim: true, maxlength: 100 },
  barcodeKeys: { type: [String], default: [], select: false },
  categoryId: { type: Schema.Types.ObjectId, ref: "ProductCategory", index: true },
  subcategory: { type: String, trim: true, maxlength: 100 },
  brand: { type: String, trim: true, maxlength: 120 },
  productType: { type: String, enum: ["physical", "service", "digital", "raw_material", "consumable", "finished_product", "bundle"], default: "physical", index: true },
  tags: { type: [String], default: [] },
  image: { type: String, trim: true, maxlength: 2000 },
  storefront: {
    published: { type: Boolean, default: false },
    description: { type: String, trim: true, maxlength: 2000, default: "" },
    price: { type: Number, min: 0 },
    featured: { type: Boolean, default: false },
    trackManualStock: { type: Boolean, default: false },
    availableQuantity: { type: Number, min: 0 },
    images: { type: [String], default: [] },
  },
  costPrice: { type: Number, min: 0, required: true },
  sellingPrice: { type: Number, min: 0, required: true },
  wholesalePrice: { type: Number, min: 0 },
  minimumSellingPrice: { type: Number, min: 0 },
  taxRate: { type: Number, min: 0, max: 100, default: 0 },
  trackInventory: { type: Boolean, default: true },
  reorderLevel: { type: Number, min: 0, default: 0 },
  reorderQuantity: { type: Number, min: 0, default: 0 },
  maximumStockLevel: { type: Number, min: 0 },
  defaultWarehouseId: { type: Schema.Types.ObjectId, ref: "Warehouse" },
  unitOfMeasurement: { type: String, trim: true, default: "piece", maxlength: 40 },
  variants: { type: [VariantSchema], default: [] },
  expiryTrackingEnabled: { type: Boolean, default: false },
  batchTrackingEnabled: { type: Boolean, default: false },
  serialTrackingEnabled: { type: Boolean, default: false },
  status: { type: String, enum: ["active", "archived"], default: "active", index: true },
  createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  updatedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
}, { timestamps: true, collection: "products", toJSON: { transform: (_doc, ret: any) => { delete ret.identifierKeys; delete ret.skuKeys; delete ret.barcodeKeys; return ret; } } });

ProductSchema.index({ businessId: 1, identifierKeys: 1 }, { unique: true });
ProductSchema.index({ businessId: 1, skuKeys: 1 });
ProductSchema.index({ businessId: 1, barcodeKeys: 1 });
ProductSchema.index({ businessId: 1, status: 1, updatedAt: -1 });
ProductSchema.index({ businessId: 1, categoryId: 1, name: 1 });
ProductSchema.index({ businessId: 1, name: "text", sku: "text", description: "text" });

export const Product = (mongoose.models.Product as mongoose.Model<ProductRecord> | undefined) ?? model<ProductRecord>("Product", ProductSchema);
