import mongoose, { Schema, Types, model } from "mongoose";

export type StoreStatus = "unpublished" | "published" | "closed";

export interface StoreRecord {
  _id: Types.ObjectId;
  businessId: Types.ObjectId;
  displayName: string;
  slug: string;
  previousSlugs: string[];
  description: string;
  logo: string;
  contactEmail: string;
  phone: string;
  address: string;
  currency: string;
  announcement: string;
  status: StoreStatus;
  socialLinks: { instagram: string; facebook: string; tiktok: string; website: string };
  policies: { shipping: string; returns: string; privacy: string };
  delivery: {
    pickupEnabled: boolean;
    localDeliveryEnabled: boolean;
    nationwideDeliveryEnabled: boolean;
    localFee: number;
    nationwideFee: number;
    freeDeliveryThreshold?: number;
    estimatedDelivery: string;
    zones: Array<{ name: string; fee: number }>;
  };
  createdAt: Date;
  updatedAt: Date;
}

const StoreSchema = new Schema<StoreRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true, unique: true },
  displayName: { type: String, trim: true, required: true, maxlength: 160 },
  slug: { type: String, trim: true, lowercase: true, required: true, unique: true, maxlength: 80 },
  previousSlugs: { type: [String], default: [] },
  description: { type: String, trim: true, maxlength: 2000, default: "" },
  logo: { type: String, trim: true, maxlength: 2000, default: "" },
  contactEmail: { type: String, trim: true, lowercase: true, maxlength: 254, default: "" },
  phone: { type: String, trim: true, maxlength: 50, default: "" },
  address: { type: String, trim: true, maxlength: 500, default: "" },
  currency: { type: String, trim: true, uppercase: true, default: "NGN", maxlength: 3 },
  announcement: { type: String, trim: true, maxlength: 300, default: "" },
  status: { type: String, enum: ["unpublished", "published", "closed"], default: "unpublished" },
  socialLinks: {
    instagram: { type: String, trim: true, maxlength: 500, default: "" },
    facebook: { type: String, trim: true, maxlength: 500, default: "" },
    tiktok: { type: String, trim: true, maxlength: 500, default: "" },
    website: { type: String, trim: true, maxlength: 500, default: "" },
  },
  policies: {
    shipping: { type: String, trim: true, maxlength: 3000, default: "" },
    returns: { type: String, trim: true, maxlength: 3000, default: "" },
    privacy: { type: String, trim: true, maxlength: 3000, default: "" },
  },
  delivery: {
    pickupEnabled: { type: Boolean, default: true },
    localDeliveryEnabled: { type: Boolean, default: false },
    nationwideDeliveryEnabled: { type: Boolean, default: false },
    localFee: { type: Number, min: 0, default: 0 },
    nationwideFee: { type: Number, min: 0, default: 0 },
    freeDeliveryThreshold: { type: Number, min: 0 },
    estimatedDelivery: { type: String, trim: true, maxlength: 120, default: "" },
    zones: {
      type: [new Schema({ name: { type: String, trim: true, maxlength: 80 }, fee: { type: Number, min: 0 } }, { _id: false })],
      default: [],
    },
  },
}, { timestamps: true, collection: "stores" });

StoreSchema.index({ businessId: 1 }, { unique: true });
StoreSchema.index({ previousSlugs: 1 });

export const Store = (mongoose.models.Store as mongoose.Model<StoreRecord> | undefined)
  ?? model<StoreRecord>("Store", StoreSchema);
