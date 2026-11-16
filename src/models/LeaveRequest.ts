import mongoose, { Schema, Types } from "mongoose";

export type LeaveStatus = "pending" | "approved" | "rejected";

export interface ILeaveRequest {
  _id: Types.ObjectId;
  businessId: Types.ObjectId;
  staffId: Types.ObjectId;
  startDate: Date;
  endDate: Date;
  reason: string;
  status: LeaveStatus;
  decisionBy?: Types.ObjectId;
  decisionAt?: Date;
  decisionNote?: string;
  createdAt: Date;
  updatedAt: Date;
}

const LeaveRequestSchema = new Schema<ILeaveRequest>(
  {
    businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true, index: true },
    staffId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    reason: { type: String, required: true, maxlength: 1000 },
    status: { type: String, enum: ["pending", "approved", "rejected"], default: "pending", required: true },
    decisionBy: { type: Schema.Types.ObjectId, ref: "User" },
    decisionAt: Date,
    decisionNote: { type: String, maxlength: 500 },
  },
  { timestamps: true, collection: "leaverequests", optimisticConcurrency: true },
);

LeaveRequestSchema.index({ businessId: 1, status: 1, startDate: 1 });

export const LeaveRequest =
  mongoose.models.LeaveRequest ||
  mongoose.model<ILeaveRequest>("LeaveRequest", LeaveRequestSchema);
