import mongoose, { Schema, Types } from "mongoose";

export interface IGoogleAuthFlow {
  _id: Types.ObjectId;
  stateHash: string;
  nonce: string;
  codeVerifier: string;
  client: "web" | "mobile";
  returnTo?: string;
  mode: "sign_in" | "link";
  userId?: Types.ObjectId;
  handoffUserId?: Types.ObjectId;
  ticketHash?: string;
  stateUsedAt?: Date;
  ticketUsedAt?: Date;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const GoogleAuthFlowSchema = new Schema<IGoogleAuthFlow>(
  {
    stateHash: { type: String, required: true, unique: true },
    nonce: { type: String, required: true },
    codeVerifier: { type: String, required: true, select: false },
    client: { type: String, enum: ["web", "mobile"], required: true },
    returnTo: { type: String },
    mode: { type: String, enum: ["sign_in", "link"], required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User" },
    handoffUserId: { type: Schema.Types.ObjectId, ref: "User" },
    ticketHash: { type: String, select: false },
    stateUsedAt: Date,
    ticketUsedAt: Date,
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
  },
  { timestamps: true, collection: "googleauthflows" },
);

export const GoogleAuthFlow = mongoose.models.GoogleAuthFlow ||
  mongoose.model<IGoogleAuthFlow>("GoogleAuthFlow", GoogleAuthFlowSchema);
