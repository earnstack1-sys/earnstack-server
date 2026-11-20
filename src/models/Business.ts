import mongoose, { Schema, Types } from "mongoose";

export interface ICashbackRange {
  min: number;
  max: number;
  percent: number;
}

export interface IBusiness {
  _id: Types.ObjectId;
  name: string;
  // other fields ...
  cashbackType: "flat" | "range"; // flat = one % for all, range = ranges
  cashbackPercent?: number; // if flat
  cashbackRanges?: ICashbackRange[]; // if range
  platformBlocked?: boolean;
  adminSuspendedAt?: Date;
  adminSuspensionReason?: string;
  platformDebt?: number;
  status: "active" | "blocked" | "pending";
}

export interface IBusiness {
  _id: Types.ObjectId;
  name: string;
  email: string;
  address?: string;
  phone?: string;
  city?: string;
  state?: string;
  logo?: string;
  description?: string;
  website?: string;
  businessCategory?: string;
  productTypes?: string[];
  salesChannels?: string[];
  hasPhysicalLocation?: boolean;
  sellsOnline?: boolean;
  hasMultipleBranches?: boolean;
  currency?: string;
  posReceiptTemplate?: "classic" | "modern" | "elegant" | "bold" | "compact";
  activeModules: string[];
  recommendedModules: string[];
  onboardingStatus?: "in_progress" | "completed";
  onboardingCompletedAt?: Date;

  ownerId: Types.ObjectId;
  isActive: boolean;
  subscriptionPlan: "FREE" | "PRO" | "ENTERPRISE";
  dailyEmailLimit: number;
  emailsSentToday: number;
  customerQuotaRevision?: number;
  staffQuotaRevision?: number;
  emailUsageResetDate: Date;

  createdAt: Date;
  updatedAt: Date;
}

const BusinessSchema = new Schema<IBusiness>(
  {
    name: { type: String, required: true },

    email: { type: String, required: true, unique: true },
    phone: { type: String },

    address: String,
    city: String,
    state: String,
    logo: String,
    description: String,
    website: String,
    businessCategory: { type: String, enum: ["retail_fashion", "restaurant_food", "beauty_services", "professional_services", "wholesale_distribution", "online_business", "other"] },
    productTypes: { type: [String], default: [] },
    salesChannels: { type: [String], default: [] },
    hasPhysicalLocation: { type: Boolean, default: false },
    sellsOnline: { type: Boolean, default: false },
    hasMultipleBranches: { type: Boolean, default: false },
    currency: { type: String, default: "NGN" },
    posReceiptTemplate: { type: String, enum: ["classic", "modern", "elegant", "bold", "compact"], default: "classic" },
    activeModules: { type: [String], default: ["cashback", "invoices"] },
    recommendedModules: { type: [String], default: [] },
    onboardingStatus: { type: String, enum: ["in_progress", "completed"], default: "in_progress" },
    onboardingCompletedAt: Date,

    ownerId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    cashbackType: { type: String, enum: ["flat", "range"], default: "flat" },
    cashbackPercent: { type: Number }, // e.g., 2 for 2%
    cashbackRanges: [
      {
        min: Number,
        max: Number,
        percent: Number,
      },
    ],

    isActive: {
      type: Boolean,
      default: true,
    },

    platformBlocked: { type: Boolean, default: false },
    adminSuspendedAt: Date,
    adminSuspensionReason: { type: String, maxlength: 1000 },

    platformDebt: { type: Number, default: 0 },
    status: {
      type: String,
      enum: ["active", "blocked", "pending"],
      default: "pending",
    },

    subscriptionPlan: {
      type: String,
      enum: ["FREE", "PRO", "ENTERPRISE"],
      default: "FREE",
    },

    dailyEmailLimit: {
      type: Number,
      default: 15,
    },

    emailsSentToday: {
      type: Number,
      default: 0,
    },
    // Incremented inside customer creation transactions to serialize quota checks.
    customerQuotaRevision: { type: Number, default: 0 },
    staffQuotaRevision: { type: Number, default: 0 },

    emailUsageResetDate: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true },
);

export const Business =
  mongoose.models.Business ||
  mongoose.model<IBusiness>("Business", BusinessSchema);
