import mongoose, { Schema, Types, model } from "mongoose";

export type ApiIntegrationType = "website" | "mobile_app" | "pos" | "ecommerce" | "custom" | "other";

export interface ApiIntegrationRecord {
  _id: Types.ObjectId;
  businessId: Types.ObjectId;
  name: string;
  integrationType: ApiIntegrationType;
  description: string;
  status: "active" | "archived";
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const ApiIntegrationSchema = new Schema<ApiIntegrationRecord>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true },
  name: { type: String, trim: true, required: true, maxlength: 120 },
  integrationType: { type: String, enum: ["website", "mobile_app", "pos", "ecommerce", "custom", "other"], required: true },
  description: { type: String, trim: true, maxlength: 500, default: "" },
  status: { type: String, enum: ["active", "archived"], default: "active" },
  createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
}, { timestamps: true, collection: "apiintegrations" });

ApiIntegrationSchema.index({ businessId: 1, createdAt: -1 });
ApiIntegrationSchema.index({ businessId: 1, name: 1 });

export const ApiIntegration = (mongoose.models.ApiIntegration as mongoose.Model<ApiIntegrationRecord> | undefined)
  ?? model<ApiIntegrationRecord>("ApiIntegration", ApiIntegrationSchema);
