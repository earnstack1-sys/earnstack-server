import mongoose, { Schema, Types } from "mongoose";

export enum UserRole {
  PLATFORM_ADMIN = "PLATFORM_ADMIN",
  BUSINESS_ADMIN = "BUSINESS_ADMIN",
  STAFF = "STAFF",
  CUSTOMER = "CUSTOMER",
}

export enum StaffRole {
  ADMIN = "ADMIN",
  STAFF = "STAFF",
}

export interface IUser {
  _id: Types.ObjectId;
  name: string;
  email?: string;
  phone?: string;
  password?: string;
  role: UserRole;

  businessId?: Types.ObjectId;
  createdBy?: Types.ObjectId;

  staffRole?: StaffRole;
  staffTagId?: string;

  customerCode?: string;
  whatsappOptIn: boolean;
  whatsappOptInAt?: Date;
  archivedAt?: Date;
  deactivationRequestedAt?: Date;
  deletionScheduledFor?: Date;

  isVerified: boolean;
  securityPin: string;
  securityPinExpires: Date;
  securityPinAttempts: number;
  securityPinLastAttempt: Date;

  // Email verification fields
  emailVerificationCode: string;
  emailVerificationCodeExpires: Date;
  lastVerificationEmailSentAt?: Date;

  // Password reset fields
  resetPasswordToken: string;
  resetPasswordExpires: Date;

  status: "active" | "blocked" | "pending" | "inactive";
  emailStatus: "valid" | "bounced" | "complaint" | "unsubscribed";

  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true },

    email: { type: String, lowercase: true },
    phone: { type: String },

    password: {
      type: String,
      required: function (this: IUser): boolean {
        return (
          this.role === UserRole.PLATFORM_ADMIN ||
          this.role === UserRole.BUSINESS_ADMIN
        );
      },
    },

    role: {
      type: String,
      enum: Object.values(UserRole),
      required: true,
    },

    businessId: {
      type: Schema.Types.ObjectId,
      ref: "Business",
      index: true,
    },

    createdBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },

    staffRole: {
      type: String,
      enum: Object.values(StaffRole),
    },

    staffTagId: String,

    customerCode: {
      type: String,
      unique: true,
      sparse: true,
    },
    whatsappOptIn: { type: Boolean, default: false },
    whatsappOptInAt: Date,
    archivedAt: Date,
    deactivationRequestedAt: Date,
    deletionScheduledFor: Date,

    /* SUPPORT SECURITY PIN */
    securityPin: String,
    securityPinExpires: Date,
    securityPinAttempts: {
      type: Number,
      default: 0,
    },
    securityPinLastAttempt: Date,

    isVerified: {
      type: Boolean,
      default: false,
    },

    // Email verification with code
    emailVerificationCode: String,
    emailVerificationCodeExpires: Date,
    lastVerificationEmailSentAt: Date,

    // Password reset with token
    resetPasswordToken: String,
    resetPasswordExpires: Date,

    status: {
      type: String,
      enum: ["active", "blocked", "pending", "inactive"],
      default: "pending",
    },
    emailStatus: {
      type: String,
      enum: ["valid", "bounced", "complaint", "unsubscribed"],
      default: "valid",
    },
  },
  { timestamps: true },
);

export const User =
  mongoose.models.User || mongoose.model<IUser>("User", UserSchema);
