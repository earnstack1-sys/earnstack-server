import mongoose, { Schema, Types } from "mongoose";

export interface IStaffActivityLog {
  _id: Types.ObjectId;
  businessId: Types.ObjectId;
  actorId: Types.ObjectId;
  staffId?: Types.ObjectId;
  action: string;
  details: Record<string, unknown>;
  createdAt: Date;
}

const StaffActivityLogSchema = new Schema<IStaffActivityLog>(
  {
    businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true, index: true },
    actorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    staffId: { type: Schema.Types.ObjectId, ref: "User" },
    action: { type: String, required: true, maxlength: 80 },
    details: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: "staffactivitylogs" },
);

StaffActivityLogSchema.index({ businessId: 1, createdAt: -1 });

export const StaffActivityLog =
  mongoose.models.StaffActivityLog ||
  mongoose.model<IStaffActivityLog>("StaffActivityLog", StaffActivityLogSchema);
