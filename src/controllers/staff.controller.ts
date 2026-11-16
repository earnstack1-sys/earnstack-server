import type { RequestHandler } from "express";
import { randomInt } from "node:crypto";
import mongoose from "mongoose";
import { z } from "zod";
import { Business, type IBusiness } from "../models/Business.js";
import { AuthSession } from "../models/AuthSession.js";
import { LeaveRequest } from "../models/LeaveRequest.js";
import { StaffActivityLog } from "../models/StaffActivityLog.js";
import { StaffRole, User, UserRole } from "../models/User.js";
import { hasStaffCapability, isBusinessOwner } from "../services/staff-permissions.js";
import { businessEmailFrom, escapeEmailHtml, renderEmail, sendEmail } from "../services/email.service.js";
import { getBusinessEntitlements, getStaffLimit } from "../services/subscription.service.js";

const staffInput = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().min(1).max(40),
});

type StaffContext = {
  business: IBusiness;
  owner: boolean;
};

async function staffContext(
  req: Parameters<RequestHandler>[0],
  res: Parameters<RequestHandler>[1],
  capability: "team:manage" | "leave:request" | "leave:review",
): Promise<StaffContext | null> {
  if (
    !req.auth?.userId ||
    !hasStaffCapability(req.auth.role, req.auth.staffRole, capability)
  ) {
    res.status(403).json({ error: "You do not have permission" });
    return null;
  }
  const owner = isBusinessOwner(req.auth.role);
  const business = owner
    ? await Business.findOne().where("ownerId").equals(req.auth.userId)
    : req.auth.businessId
      ? await Business.findOne().where("_id").equals(req.auth.businessId)
      : null;
  if (!business || (!owner && !req.auth.businessId)) {
    res.status(404).json({ error: "Business not found" });
    return null;
  }
  return { business: business as IBusiness, owner };
}

function publicStaff(staff: InstanceType<typeof User>) {
  return {
    _id: staff._id,
    name: staff.name,
    email: staff.email,
    phone: staff.phone,
    staffTagId: staff.staffTagId,
    staffRole: staff.staffRole ?? StaffRole.STAFF,
    status: staff.status,
    isVerified: staff.isVerified,
    createdAt: staff.createdAt,
  };
}

async function newStaffTag(businessName: string, name: string, phone: string) {
  const prefix = (businessName || "BUS").slice(0, 3).toUpperCase();
  const base = `${prefix}${name.slice(0, 2).toUpperCase()}${phone.slice(-3)}`;
  for (let attempt = 0; attempt < 20; attempt++) {
    const tag = attempt === 0 ? base : `${base}${randomInt(0, 10_000).toString().padStart(4, "0")}`;
    if (!(await User.exists({ staffTagId: tag }))) return tag;
  }
  throw new Error("Unable to generate a unique staff tag");
}

async function logStaffActivity(
  businessId: unknown,
  actorId: string,
  action: string,
  staffId?: unknown,
  details: Record<string, unknown> = {},
) {
  await StaffActivityLog.create({
    businessId,
    actorId,
    ...(staffId ? { staffId } : {}),
    action,
    details,
  });
}

export const listStaff: RequestHandler = async (req, res) => {
  const context = await staffContext(req, res, "team:manage");
  if (!context) return;
  const [staff, currentStaff, entitlements] = await Promise.all([User.find()
    .where("businessId").equals(context.business._id)
    .where("role").equals(UserRole.STAFF)
    .select("name email phone staffTagId staffRole status isVerified createdAt")
    .sort({ createdAt: -1 })
    .lean(), User.countDocuments({ businessId: context.business._id, role: UserRole.STAFF }), getBusinessEntitlements(context.business._id)]);
  const staffLimit = getStaffLimit(entitlements.subscription.plan);
  res.json({ staff: staff.map((person) => ({
    ...person,
    staffRole: person.staffRole ?? StaffRole.STAFF,
  })), staffAllowance: { plan: entitlements.subscription.plan, currentStaff, staffLimit, remainingStaff: staffLimit === null ? null : Math.max(0, staffLimit - currentStaff), unlimited: staffLimit === null } });
};

export const createStaff: RequestHandler = async (req, res) => {
  const context = await staffContext(req, res, "team:manage");
  if (!context) return;
  const parsed = staffInput.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, error: "Valid name, email, and phone are required" });
    return;
  }
  const { name, phone } = parsed.data;
  const email = parsed.data.email.toLowerCase();
  const entitlements = await getBusinessEntitlements(context.business._id);
  const staffLimit = getStaffLimit(entitlements.subscription.plan);
  const session = await mongoose.startSession();
  let staff: InstanceType<typeof User> | undefined;
  let limitError: { currentStaff: number; staffLimit: number } | undefined;
  let duplicateError: "email" | "phone" | undefined;
  try {
    await session.withTransaction(async () => {
      const businessLock = await Business.findOne().where("_id").equals(context.business._id).session(session);
      if (!businessLock) throw Object.assign(new Error("Business not found"), { status: 404 });
      businessLock.staffQuotaRevision = (businessLock.staffQuotaRevision ?? 0) + 1;
      await businessLock.save({ session });
      const currentStaff = await User.countDocuments({ businessId: context.business._id, role: UserRole.STAFF }).session(session);
      if (staffLimit !== null && currentStaff >= staffLimit) {
        limitError = { currentStaff, staffLimit };
        throw Object.assign(new Error("You have reached the maximum number of staff allowed on your current plan."), { code: "STAFF_LIMIT_REACHED" });
      }
      const duplicate = await User.findOne().where("businessId").equals(context.business._id).where("role").equals(UserRole.STAFF).or([{ email }, { phone }]).session(session).select("email phone");
      if (duplicate) {
        duplicateError = duplicate.email === email ? "email" : "phone";
        throw Object.assign(new Error("A staff member with this email or phone already exists"), { code: "STAFF_DUPLICATE" });
      }
      const staffTagId = await newStaffTag(context.business.name, name, phone);
      const created = await User.create([{
        name, email, phone, role: UserRole.STAFF, staffRole: StaffRole.STAFF,
        businessId: context.business._id, createdBy: req.auth!.userId, staffTagId,
        isVerified: true, status: "active",
      }], { session });
      if (!created?.[0]) throw new Error("Unable to create staff account");
      staff = created[0];
    });
  } catch (error) {
    const failure = error as { code?: string | number; status?: number; message?: string };
    if (failure.code === "STAFF_LIMIT_REACHED" && limitError) {
      res.status(403).json({ success: false, code: "STAFF_LIMIT_REACHED", message: failure.message, data: { plan: entitlements.subscription.plan, staffLimit: limitError.staffLimit, currentStaff: limitError.currentStaff, remainingStaff: 0, upgradeRequired: entitlements.subscription.plan !== "business" } });
      return;
    }
    if (failure.code === "STAFF_DUPLICATE" && duplicateError) {
      res.status(409).json({ success: false, error: duplicateError === "email" ? "A staff member with this email already exists" : "A staff member with this phone number already exists" });
      return;
    }
    if (failure.status === 404) { res.status(404).json({ error: failure.message }); return; }
    if (typeof failure.code === "number" && failure.code === 11000) { res.status(409).json({ success: false, error: "A staff member with this email or phone already exists" }); return; }
    throw error;
  } finally {
    await session.endSession();
  }
  if (!staff) throw new Error("Unable to create staff account");
  await logStaffActivity(context.business._id, req.auth!.userId, "staff.created", staff._id, {
    staffRole: StaffRole.STAFF,
  });
  void sendEmail({
    to: email,
    from: businessEmailFrom(context.business.name),
    replyTo: context.business.email,
    subject: `Welcome to ${context.business.name}`,
    html: renderEmail({
      title: `Welcome to ${context.business.name}`,
      recipientName: name,
      businessName: context.business.name,
      contentHtml: `<p>You have been added to the ${escapeEmailHtml(context.business.name)} team.</p><p>Your staff reference is <strong>${escapeEmailHtml(staff.staffTagId ?? "")}</strong>.</p><p>The business team can share your account sign-in instructions with you directly.</p>`,
    }),
  }).catch(() => undefined);
  res.status(201).json({ success: true, staff: publicStaff(staff) });
};

export const updateStaff: RequestHandler = async (req, res) => {
  const context = await staffContext(req, res, "team:manage");
  if (!context) return;
  const parsed = z.object({
    staffId: z.string().min(1),
    name: z.string().trim().min(1).max(120).optional(),
    email: z.string().trim().email().max(254).optional(),
    phone: z.string().trim().min(1).max(40).optional(),
  }).strict().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, error: "Invalid staff details" });
    return;
  }
  const { staffId, ...fields } = parsed.data;
  const staff = await User.findOne()
    .where("_id").equals(staffId)
    .where("businessId").equals(context.business._id)
    .where("role").equals(UserRole.STAFF);
  if (!staff || (!context.owner && staff.staffRole === StaffRole.ADMIN)) {
    res.status(404).json({ error: "Staff not found" });
    return;
  }
  const email = fields.email?.toLowerCase();
  for (const [field, value] of [["email", email], ["phone", fields.phone]] as const) {
    if (value && await User.findOne()
      .where("businessId").equals(context.business._id)
      .where(field).equals(value)
      .where("_id").ne(staff._id)) {
      res.status(409).json({ success: false, error: `Another staff member is already using this ${field}` });
      return;
    }
  }
  const changedFields: string[] = [];
  if (fields.name && fields.name !== staff.name) {
    staff.name = fields.name;
    changedFields.push("name");
  }
  if (email && email !== staff.email) {
    staff.email = email;
    changedFields.push("email");
  }
  if (fields.phone && fields.phone !== staff.phone) {
    staff.phone = fields.phone;
    changedFields.push("phone");
  }
  if (changedFields.includes("name") || changedFields.includes("phone")) {
    staff.staffTagId = await newStaffTag(context.business.name, staff.name, staff.phone ?? "");
    changedFields.push("staffTagId");
  }
  if (changedFields.length === 0) {
    res.json({ success: true, staff: publicStaff(staff) });
    return;
  }
  await staff.save();
  if (changedFields.includes("staffTagId")) {
    await AuthSession.updateMany({ userId: staff._id, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
  }
  await logStaffActivity(context.business._id, req.auth!.userId, "staff.updated", staff._id, { changedFields });
  res.json({ success: true, staff: publicStaff(staff) });
};

export const updateStaffRole: RequestHandler = async (req, res) => {
  const context = await staffContext(req, res, "team:manage");
  if (!context) return;
  if (!context.owner) {
    res.status(403).json({ error: "Only the business owner can assign staff roles" });
    return;
  }
  const parsed = z.object({
    staffId: z.string().min(1),
    staffRole: z.nativeEnum(StaffRole),
  }).strict().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "A valid staff role is required" });
    return;
  }
  const staff = await User.findOne()
    .where("_id").equals(parsed.data.staffId)
    .where("businessId").equals(context.business._id)
    .where("role").equals(UserRole.STAFF);
  if (!staff) {
    res.status(404).json({ error: "Staff not found" });
    return;
  }
  const previousRole = staff.staffRole ?? StaffRole.STAFF;
  if (previousRole !== parsed.data.staffRole) {
    staff.staffRole = parsed.data.staffRole;
    await staff.save();
    await AuthSession.updateMany({ userId: staff._id, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
    await logStaffActivity(context.business._id, req.auth!.userId, "staff.role_changed", staff._id, {
      from: previousRole,
      to: parsed.data.staffRole,
    });
  }
  res.json({ success: true, staff: publicStaff(staff) });
};

export const deleteStaff: RequestHandler = async (req, res) => {
  const context = await staffContext(req, res, "team:manage");
  if (!context) return;
  const parsed = z.string().safeParse(req.body?.staffId);
  if (!parsed.success || !mongoose.isValidObjectId(parsed.data)) {
    res.status(400).json({ error: "Staff ID is required" });
    return;
  }
  const staff = await User.findOne()
    .where("_id").equals(parsed.data)
    .where("businessId").equals(context.business._id)
    .where("role").equals(UserRole.STAFF);
  if (!staff || (!context.owner && staff.staffRole === StaffRole.ADMIN)) {
    res.status(404).json({ error: "Staff not found" });
    return;
  }
  if (staff._id.toString() === req.auth!.userId) {
    res.status(400).json({ error: "You cannot delete your own account" });
    return;
  }
  await logStaffActivity(context.business._id, req.auth!.userId, "staff.deleted", staff._id, {
    staffRole: staff.staffRole ?? StaffRole.STAFF,
  });
  await Promise.all([
    User.deleteOne().where("_id").equals(staff._id).where("businessId").equals(context.business._id),
    AuthSession.updateMany({ userId: staff._id, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } }),
  ]);
  res.json({ success: true, message: "Staff deleted successfully" });
};

export const listStaffActivity: RequestHandler = async (req, res) => {
  const context = await staffContext(req, res, "team:manage");
  if (!context) return;
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const items = await StaffActivityLog.find().where("businessId").equals(context.business._id)
    .populate("actorId", "name")
    .populate("staffId", "name")
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();
  res.json({ items });
};

export const listLeaveRequests: RequestHandler = async (req, res) => {
  const context = await staffContext(req, res, "leave:request");
  if (!context) return;
  const manager = hasStaffCapability(req.auth!.role, req.auth!.staffRole, "leave:review");
  let leaveQuery = LeaveRequest.find().where("businessId").equals(context.business._id);
  if (!manager) leaveQuery = leaveQuery.where("staffId").equals(req.auth!.userId);
  const items = await leaveQuery
    .populate("staffId", "name staffTagId")
    .populate("decisionBy", "name")
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();
  res.json({ items, canReview: manager });
};

export const createLeaveRequest: RequestHandler = async (req, res) => {
  const context = await staffContext(req, res, "leave:request");
  if (!context) return;
  if (req.auth!.role !== UserRole.STAFF) {
    res.status(403).json({ error: "Only staff members can request leave" });
    return;
  }
  const parsed = z.object({
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    reason: z.string().trim().min(1).max(1000),
  }).strict().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Valid leave dates and a reason are required" });
    return;
  }
  const startDate = new Date(`${parsed.data.startDate}T00:00:00.000Z`);
  const endDate = new Date(`${parsed.data.endDate}T00:00:00.000Z`);
  if (endDate < startDate) {
    res.status(400).json({ error: "Leave end date must be on or after the start date" });
    return;
  }
  const leave = await LeaveRequest.create({
    businessId: context.business._id,
    staffId: req.auth!.userId,
    startDate,
    endDate,
    reason: parsed.data.reason,
  });
  await logStaffActivity(context.business._id, req.auth!.userId, "leave.requested", req.auth!.userId, {
    leaveRequestId: leave._id.toString(),
  });
  res.status(201).json({ leaveRequest: leave });
};

export const decideLeaveRequest: RequestHandler = async (req, res) => {
  const context = await staffContext(req, res, "leave:review");
  if (!context) return;
  const parsed = z.object({
    decision: z.enum(["approved", "rejected"]),
    note: z.string().trim().max(500).optional(),
  }).strict().safeParse(req.body);
  const leaveId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  if (!parsed.success || !leaveId || !mongoose.isValidObjectId(leaveId)) {
    res.status(400).json({ error: "A valid leave decision is required" });
    return;
  }
  const pendingLeave = await LeaveRequest.findOne()
    .where("_id").equals(leaveId)
    .where("businessId").equals(context.business._id)
    .where("status").equals("pending");
  if (!pendingLeave) {
    res.status(404).json({ error: "Pending leave request not found" });
    return;
  }
  if (
    req.auth!.role === UserRole.STAFF &&
    pendingLeave.staffId.toString() === req.auth!.userId
  ) {
    res.status(403).json({ error: "You cannot decide your own leave request" });
    return;
  }
  pendingLeave.status = parsed.data.decision;
  pendingLeave.decisionBy = new mongoose.Types.ObjectId(req.auth!.userId);
  pendingLeave.decisionAt = new Date();
  if (parsed.data.note) pendingLeave.decisionNote = parsed.data.note;
  const leave = await pendingLeave.save();
  await logStaffActivity(context.business._id, req.auth!.userId, "leave.decided", leave.staffId, {
    leaveRequestId: leave._id.toString(),
    decision: parsed.data.decision,
  });
  res.json({ leaveRequest: leave });
};

