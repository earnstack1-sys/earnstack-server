import type { RequestHandler } from "express";
import { z } from "zod";
import { User, UserRole } from "../models/User.js";
import { Business } from "../models/Business.js";
import { Wallet } from "../models/Wallet.js";
import { WalletTransaction } from "../models/WalletTransaction.js";
import { AuthSession } from "../models/AuthSession.js";

const safeUserFields = "-password -googleSubject -securityPin -securityPinExpires -securityPinAttempts -securityPinLastAttempt -emailVerificationCode -emailVerificationCodeExpires -resetPasswordToken -resetPasswordExpires -__v";

export const getBusinessProfile: RequestHandler = async (req, res) => {
  const userId = req.auth?.userId;
  if (!userId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  if (req.auth?.role === UserRole.STAFF) {
    const [staff, business] = await Promise.all([
      User.findOne().where("_id").equals(userId).where("businessId").equals(req.auth.businessId).where("role").equals(UserRole.STAFF).select(safeUserFields),
      Business.findOne().where("_id").equals(req.auth.businessId).select("_id name logo description currency businessCategory"),
    ]);
    if (!staff || !business) {
      res.status(404).json({ error: "Business profile not found" });
      return;
    }
    res.json({
      admin: staff,
      business,
      staffs: [],
      customers: [],
      wallets: [],
      walletTransactions: [],
      stats: { staffCount: 0, customerCount: 0, walletCount: 0, transactionCount: 0 },
    });
    return;
  }
  const admin = await User.findOne().where("_id").equals(userId).select(safeUserFields);
  if (!admin || ![UserRole.BUSINESS_ADMIN, UserRole.STAFF].includes(admin.role)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const business = admin.role === UserRole.BUSINESS_ADMIN
    ? await Business.findOne().where("ownerId").equals(admin._id)
    : await Business.findOne().where("_id").equals(admin.businessId);
  if (!business) {
    res.status(404).json({ error: "Business not found" });
    return;
  }

  const [staffs, customers] = await Promise.all([
    User.find().where("businessId").equals(business._id).where("role").equals(UserRole.STAFF).select(safeUserFields),
    User.find().where("businessId").equals(business._id).where("role").equals(UserRole.CUSTOMER).select(safeUserFields),
  ]);
  const customerIds = customers.map((customer) => customer._id);
  const [wallets, walletTransactions] = await Promise.all([
    Wallet.find().where("customerId").in(customerIds).select("-__v"),
    WalletTransaction.find().where("businessId").equals(business._id)
      .populate("customerId", "name phone")
      .sort({ createdAt: -1 }),
  ]);

  res.json({
    admin,
    business,
    staffs,
    customers,
    wallets,
    walletTransactions,
    stats: {
      staffCount: staffs.length,
      customerCount: customers.length,
      walletCount: wallets.length,
      transactionCount: walletTransactions.length,
    },
  });
};

const cashbackRangeSchema = z.object({
  min: z.number().finite().min(0),
  max: z.number().finite().min(0),
  percent: z.number().finite().min(0).max(100),
}).refine((range) => range.max >= range.min, "Cashback range max must not be less than min");

const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  email: z.string().trim().email().max(254).optional(),
  phone: z.string().trim().max(40).optional(),
  city: z.string().trim().max(120).optional(),
  state: z.string().trim().max(120).optional(),
  address: z.string().trim().max(300).optional(),
  motto: z.string().trim().max(300).optional(),
  description: z.string().trim().max(2000).optional(),
  website: z.string().trim().max(500).optional(),
  cashbackType: z.enum(["flat", "range"]).optional(),
  cashbackPercent: z.number().finite().min(0).max(100).optional(),
  cashbackRanges: z.array(cashbackRangeSchema).max(50).optional(),
}).refine((data) => Object.keys(data).length > 0, "At least one profile field is required");

export const updateBusinessProfile: RequestHandler = async (req, res) => {
  const parsed = updateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid profile details", details: parsed.error.flatten().fieldErrors });
    return;
  }
  const admin = await User.findOne().where("_id").equals(req.auth?.userId);
  if (!admin || admin.role !== UserRole.BUSINESS_ADMIN) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const data = parsed.data;
  const phone = data.phone?.trim();
  if (phone) {
    const phoneExists = await User.findOne()
      .where("phone").equals(phone)
      .where("_id").ne(admin._id);
    if (phoneExists) {
      res.status(400).json({ error: "Phone number is already used by another account." });
      return;
    }
  }
  if (data.name !== undefined) admin.name = data.name.trim();
  if (data.email !== undefined) admin.email = data.email.trim().toLowerCase();
  if (phone !== undefined) admin.phone = phone;
  await admin.save();
  const updatedAdmin = await User.findOne().where("_id").equals(admin._id).select(safeUserFields);

  const business = await Business.findOne().where("ownerId").equals(admin._id);
  if (business) {
    if (data.name !== undefined) business.name = data.name.trim();
    if (data.description !== undefined) business.description = data.description.trim();
    if (data.website !== undefined) business.website = data.website.trim();
    if (data.address !== undefined) business.address = data.address.trim();
    if (phone !== undefined) business.phone = phone;
    if (data.city !== undefined) business.city = data.city.trim();
    if (data.state !== undefined) business.state = data.state.trim();
    if (data.cashbackType !== undefined) business.cashbackType = data.cashbackType;
    if (data.cashbackPercent !== undefined) business.cashbackPercent = data.cashbackPercent;
    if (data.cashbackRanges !== undefined) business.cashbackRanges = data.cashbackRanges;
    await business.save();
  }
  const updatedBusiness = business ? await Business.findOne().where("_id").equals(business._id).select("-__v") : null;
  res.json({ admin: updatedAdmin, business: updatedBusiness });
};

export const deleteBusinessAccount: RequestHandler = async (req, res) => {
  const admin = await User.findOne().where("_id").equals(req.auth?.userId);
  if (!admin || admin.role !== UserRole.BUSINESS_ADMIN) { res.status(403).json({ error: "Forbidden" }); return; }
  const business = await Business.findOne().where("ownerId").equals(admin._id);
  if (!business) { res.status(404).json({ error: "Business not found" }); return; }
  const now = new Date();
  const deletionScheduledFor = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  admin.status = "inactive";
  admin.deactivationRequestedAt = now;
  admin.deletionScheduledFor = deletionScheduledFor;
  admin.set({
    securityPin: undefined,
    securityPinExpires: undefined,
    resetPasswordToken: undefined,
    resetPasswordExpires: undefined,
  });
  await admin.save();
  await AuthSession.updateMany(
    { userId: admin._id, revokedAt: { $exists: false } },
    { $set: { revokedAt: now } },
  );
  res.status(202).json({
    inactive: true,
    deletionScheduledFor,
    message: "Your account is inactive. Sign in within 30 days to cancel the deletion request. Your business data remains saved.",
  });
};
