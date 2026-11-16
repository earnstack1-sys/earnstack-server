import mongoose, { Schema, Types, model } from "mongoose";

export interface ApiRequestLogRecord {
  _id: Types.ObjectId;
  businessId: Types.ObjectId;
  apiKeyId: Types.ObjectId;
  integrationId: Types.ObjectId;
  requestId: string;
  method: string;
  path: string;
  statusCode: number;
  responseTimeMs: number;
  environment: "test" | "live";
  errorCode?: string;
  createdAt: Date;
  expiresAt: Date;
}

const ApiRequestLogSchema = new Schema<ApiRequestLogRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true },
  apiKeyId: { type: Schema.Types.ObjectId, ref: "ApiKey", required: true },
  integrationId: { type: Schema.Types.ObjectId, ref: "ApiIntegration", required: true },
  requestId: { type: String, required: true, maxlength: 128 },
  method: { type: String, required: true, maxlength: 10 },
  path: { type: String, required: true, maxlength: 200 },
  statusCode: { type: Number, required: true, min: 100, max: 599 },
  responseTimeMs: { type: Number, required: true, min: 0 },
  environment: { type: String, enum: ["test", "live"], required: true },
  errorCode: { type: String, maxlength: 80 },
  createdAt: { type: Date, required: true, default: Date.now },
  expiresAt: { type: Date, required: true },
}, { versionKey: false, collection: "apirequestlogs" });

ApiRequestLogSchema.index({ businessId: 1, createdAt: -1 });
ApiRequestLogSchema.index({ businessId: 1, apiKeyId: 1, createdAt: -1 });
ApiRequestLogSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const ApiRequestLog = (mongoose.models.ApiRequestLog as mongoose.Model<ApiRequestLogRecord> | undefined)
  ?? model<ApiRequestLogRecord>("ApiRequestLog", ApiRequestLogSchema);
