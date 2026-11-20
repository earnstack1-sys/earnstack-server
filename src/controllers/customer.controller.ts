import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { Business } from "../models/Business.js";
import { User, UserRole } from "../models/User.js";
import { Wallet } from "../models/Wallet.js";
import { WalletTransaction } from "../models/WalletTransaction.js";
import { businessEmailFrom, renderEmail, sendEmail } from "../services/email.service.js";
import { getBusinessEntitlements, getCustomerLimit } from "../services/subscription.service.js";

const safeFields =
  "-password -securityPin -securityPinExpires -securityPinAttempts -securityPinLastAttempt -emailVerificationCode -emailVerificationCodeExpires -resetPasswordToken -resetPasswordExpires -__v";
const emailSchema = z.string().trim().email().max(254);
const addSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: emailSchema,
  phone: z.string().trim().min(1).max(40),
  whatsappOptIn: z.boolean().optional().default(false),
});
const updateSchema = z
  .object({
    customerId: z.string().min(1),
    name: z.string().trim().min(1).max(120).optional(),
    email: emailSchema.optional(),
    phone: z.string().trim().min(1).max(40).optional(),
    whatsappOptIn: z.boolean().optional(),
  })
  .refine(
    (v) =>
      v.name !== undefined || v.email !== undefined || v.phone !== undefined || v.whatsappOptIn !== undefined,
  );

function authorized(req: Parameters<RequestHandler>[0]): boolean {
  return (
    !!req.auth?.businessId &&
    [UserRole.BUSINESS_ADMIN, UserRole.STAFF].includes(
      req.auth.role as UserRole,
    )
  );
}

export const createCustomer: RequestHandler = async (req, res) => {
  if (!authorized(req)) {
    res.status(403).json({ error: "Business access is required" });
    return;
  }
  const parsed = addSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({
        success: false,
        error: "Name, valid email, and phone are required",
      });
    return;
  }
  const businessId = req.auth!.businessId!;
  const [business, entitlements] = await Promise.all([
    Business.findOne().where("_id").equals(businessId),
    getBusinessEntitlements(businessId),
  ]);
  if (!business) { res.status(404).json({ error: "Business not found" }); return; }
  const limit = getCustomerLimit(entitlements.subscription.plan);
  const { name, email, phone, whatsappOptIn } = parsed.data;
  const session = await mongoose.startSession();
  let customer: InstanceType<typeof User> | undefined;
  let quotaError: { currentCustomers: number; customerLimit: number } | undefined;
  try {
    await session.withTransaction(async () => {
      // The business document write serializes concurrent customer-creation transactions.
      const lockedBusiness = await Business.findOne().where("_id").equals(businessId).session(session);
      if (!lockedBusiness) throw Object.assign(new Error("Business not found"), { status: 404 });
      lockedBusiness.customerQuotaRevision = (lockedBusiness.customerQuotaRevision ?? 0) + 1;
      await lockedBusiness.save({ session });
      const currentCustomers = await User.countDocuments({ businessId, role: UserRole.CUSTOMER }).session(session);
      if (limit !== null && currentCustomers >= limit) {
        quotaError = { currentCustomers, customerLimit: limit };
        throw Object.assign(new Error("You have reached the maximum number of customers allowed on your current plan."), { code: "CUSTOMER_LIMIT_REACHED" });
      }
      const duplicate = await User.findOne().where("businessId").equals(businessId).where("role").equals(UserRole.CUSTOMER).or([{ email: email.toLowerCase() }, { phone }]).session(session).select("_id");
      if (duplicate) throw Object.assign(new Error("Customer with this email or phone already exists in this business"), { status: 409 });
      const nextNumber = currentCustomers + 1;
      const customerCode = `${lockedBusiness.name}-${String(nextNumber).padStart(4, "0")}`;
      const created = await User.create([{
        name,
        email: email.toLowerCase(),
        phone,
        whatsappOptIn,
        ...(whatsappOptIn ? { whatsappOptInAt: new Date() } : {}),
        role: UserRole.CUSTOMER,
        businessId: lockedBusiness._id,
        createdBy: req.auth!.userId,
        customerCode,
      }], { session });
      if (!created?.[0]) throw new Error("Customer creation failed");
      customer = created[0];
      await Wallet.create([{
        customerId: customer._id,
        businessId: lockedBusiness._id,
        balance: 0,
      }], { session });
    });
  } catch (error) {
    const failure = error as { code?: string | number; status?: number; message?: string };
    if (failure.code === "CUSTOMER_LIMIT_REACHED" && quotaError) {
      res.status(403).json({ success: false, code: "CUSTOMER_LIMIT_REACHED", message: failure.message, data: { plan: entitlements.subscription.plan, customerLimit: quotaError.customerLimit, currentCustomers: quotaError.currentCustomers, remainingCustomers: 0, upgradeRequired: entitlements.subscription.plan !== "business" } });
      return;
    }
    if (failure.status === 404 || failure.status === 409) {
      res.status(failure.status).json({ success: false, error: failure.message });
      return;
    }
    if ((failure as { code?: number }).code === 11000) {
      res
        .status(409)
        .json({
          success: false,
          error: "Customer already exists in this business",
        });
      return;
    }
    throw error;
  } finally {
    await session.endSession();
  }
  if (!customer) throw new Error("Customer creation did not complete");
  if (customer.email) {
    void sendEmail({
      to: customer.email,
      from: businessEmailFrom(business.name),
      replyTo: business.email,
      subject: `Welcome to ${business.name}`,
      html: renderEmail({
        title: `Welcome to ${business.name}`,
        recipientName: customer.name,
        businessName: business.name,
        contentHtml: `<p>You have been added as a customer. We are glad to have you with us.</p><p>When you shop with us, you can earn cashback on eligible purchases. We look forward to serving you.</p>`,
      }),
    }).catch(() => undefined);
  }
  res
    .status(201)
      .json({
      success: true,
      message: "Customer created successfully",
      customer,
    });
};

export const updateCustomer: RequestHandler = async (req, res) => {
  if (!authorized(req)) {
    res.status(403).json({ error: "Business access is required" });
    return;
  }
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      error: parsed.error.issues[0]?.message ?? "Invalid customer details",
      details: parsed.error.issues.map((issue) => ({ field: issue.path.join("."), message: issue.message })),
    });
    return;
  }
  const { customerId, ...fields } = parsed.data;
  const businessId = req.auth!.businessId!;
  for (const field of ["email", "phone"] as const) {
    if (fields[field]) {
      const exists = await User.findOne()
        .where("businessId")
        .equals(businessId)
        .where(field)
        .equals(fields[field])
        .where("_id")
        .ne(customerId);
      if (exists) {
        res
          .status(409)
          .json({
            success: false,
            error:
              field === "email"
                ? "Another customer is already using this email"
                : "Another customer is already using this phone number",
          });
        return;
      }
    }
  }
  const customer = await User.findOne()
    .where("_id")
    .equals(customerId)
    .where("businessId")
    .equals(businessId)
    .where("role")
    .equals(UserRole.CUSTOMER);
  if (!customer) {
    res.status(404).json({ error: "Customer not found" });
    return;
  }
  if (fields.name !== undefined) customer.name = fields.name;
  if (fields.email !== undefined) customer.email = fields.email.toLowerCase();
  if (fields.phone !== undefined) customer.phone = fields.phone;
  if (fields.whatsappOptIn !== undefined) {
    customer.whatsappOptIn = fields.whatsappOptIn;
    customer.whatsappOptInAt = fields.whatsappOptIn ? customer.whatsappOptInAt ?? new Date() : undefined;
  }
  await customer.save();
  res.json({
    success: true,
    message: "Customer updated successfully",
    customer,
  });
};

export const deleteCustomer: RequestHandler = async (req, res) => {
  if (!authorized(req)) {
    res.status(403).json({ error: "Business access is required" });
    return;
  }
  const customerId = String(req.query.customerId ?? "");
  if (!customerId) {
    res.status(400).json({ error: "Customer ID required" });
    return;
  }
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const customer = await User.findOne()
        .where("_id")
        .equals(customerId)
        .where("businessId")
        .equals(req.auth!.businessId)
        .where("role")
        .equals(UserRole.CUSTOMER)
        .session(session);
      if (!customer)
        throw Object.assign(new Error("Customer not found"), { status: 404 });
      customer.archivedAt = new Date();
      await customer.save({ session });
    });
    res.json({ message: "Customer archived. Their transaction history and wallet were preserved." });
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status) res.status(status).json({ error: (error as Error).message });
    else throw error;
  } finally {
    await session.endSession();
  }
};

export const getCustomerDetails: RequestHandler = async (req, res) => {
  if (!authorized(req)) {
    res.status(403).json({ error: "Business access is required" });
    return;
  }
  const customerId = String(req.params.id ?? req.body.customerId ?? "");
  const customer = await User.findOne()
    .where("_id")
    .equals(customerId)
    .where("businessId")
    .equals(req.auth!.businessId)
    .where("role")
    .equals(UserRole.CUSTOMER)
    .select(safeFields);
  if (!customer) {
    res.status(404).json({ error: "Customer not found" });
    return;
  }
  const [wallet, transactions] = await Promise.all([
    Wallet.findOne()
      .where("customerId")
      .equals(customer._id)
      .where("businessId")
      .equals(req.auth!.businessId),
    WalletTransaction.find()
      .where("customerId")
      .equals(customer._id)
      .where("businessId")
      .equals(req.auth!.businessId)
      .sort({ createdAt: -1 }),
  ]);
  res.json({ customer, wallet, transactions });
};

export const getCustomerWallet: RequestHandler = async (req, res) => {
  if (!authorized(req)) {
    res.status(403).json({ error: "Business access is required" });
    return;
  }
  const wallet = await Wallet.findOne()
    .where("customerId")
    .equals(req.params.id)
    .where("businessId")
    .equals(req.auth!.businessId)
    .populate("customerId", "name email phone");
  if (!wallet) {
    res.status(404).json({ error: "Wallet not found" });
    return;
  }
  res.json({ wallet });
};

export const getCustomerTransactions: RequestHandler = async (req, res) => {
  if (!authorized(req)) {
    res.status(403).json({ error: "Business access is required" });
    return;
  }
  const customer = await User.findOne()
    .where("_id")
    .equals(req.params.id)
    .where("businessId")
    .equals(req.auth!.businessId)
    .where("role")
    .equals(UserRole.CUSTOMER)
    .select("_id");
  if (!customer) {
    res.status(404).json({ error: "Customer not found" });
    return;
  }
  const transactions = await WalletTransaction.find()
    .where("customerId")
    .equals(customer._id)
    .where("businessId")
    .equals(req.auth!.businessId)
    .sort({ createdAt: -1 });
  res.json({ transactions });
};

