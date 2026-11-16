import mongoose, { Schema, Types, model } from "mongoose";

export interface ApiRateLimitCounterRecord {
  _id: Types.ObjectId;
  businessId: Types.ObjectId;
  apiKeyId: Types.ObjectId;
  windowStart: Date;
  count: number;
  expiresAt: Date;
}

const ApiRateLimitCounterSchema = new Schema<ApiRateLimitCounterRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true },
  apiKeyId: { type: Schema.Types.ObjectId, ref: "ApiKey", required: true },
  windowStart: { type: Date, required: true },
  count: { type: Number, min: 0, required: true, default: 0 },
  expiresAt: { type: Date, required: true },
}, { versionKey: false, collection: "apiratelimitcounters" });

ApiRateLimitCounterSchema.index({ apiKeyId: 1, windowStart: 1 }, { unique: true });
ApiRateLimitCounterSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const ApiRateLimitCounter = (mongoose.models.ApiRateLimitCounter as mongoose.Model<ApiRateLimitCounterRecord> | undefined)
  ?? model<ApiRateLimitCounterRecord>("ApiRateLimitCounter", ApiRateLimitCounterSchema);
