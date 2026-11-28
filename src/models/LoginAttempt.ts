import mongoose, { Schema } from "mongoose";

export interface ILoginAttempt {
  key: string;
  failedAttempts: number;
  lockedUntil?: Date;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const LoginAttemptSchema = new Schema<ILoginAttempt>(
  {
    key: { type: String, required: true, unique: true, select: false },
    failedAttempts: { type: Number, required: true, default: 0 },
    lockedUntil: Date,
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
  },
  { timestamps: true, collection: "loginattempts" },
);

export const LoginAttempt = mongoose.models.LoginAttempt ||
  mongoose.model<ILoginAttempt>("LoginAttempt", LoginAttemptSchema);
