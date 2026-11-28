import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { Business } from "../models/Business.js";
import { User, UserRole } from "../models/User.js";
import { Wallet } from "../models/Wallet.js";
import { WalletTransaction } from "../models/WalletTransaction.js";
import {
  businessEmailFrom,
  renderEmail,
  sendEmail,
} from "../services/email.service.js";
import {
  getBusinessEntitlements,
  getCustomerLimit,
} from "../services/subscription.service.js";
import { ApiError } from "../utils/ApiError.js";

const safeFields =
  "-password -securityPin -securityPinExpires -securityPinAttempts -securityPinLastAttempt -emailVerificationCode -emailVerificationCodeExpires -resetPasswordToken -resetPasswordExpires -__v";
const emailSchema = z.string().trim().email().max(254);
const phoneSchema = z.string().trim().min(1).max(40)
  .regex(/^\+?[0-9()\s.-]+$/, "Please enter a valid phone number.")
  .refine((value) => value.replace(/\D/g, "").length >= 8 && value.replace(/\D/g, "").length <= 15, "Please enter a phone number with 8 to 15 digits.");
const channelPreferencesSchema = z.object({
  email: z.boolean().optional(),
  whatsapp: z.boolean().optional(),
  sms: z.boolean().optional(),
});
const communicationPreferencesSchema = z
  .object({
    cashback: channelPreferencesSchema,
    marketing: channelPreferencesSchema,
  })
  .default({ cashback: {}, marketing: {} });
const addSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: emailSchema,
  phone: phoneSchema,
  whatsappOptIn: z.boolean().optional().default(false),
  smsOptIn: z.boolean().optional().default(false),
  communicationPreferences: communicationPreferencesSchema,
});
const updateSchema = z
  .object({
    customerId: z.string().min(1),
    name: z.string().trim().min(1).max(120).optional(),
    email: emailSchema.optional(),
    phone: phoneSchema.optional(),
    status: z.enum(["active", "inactive", "pending"]).optional(),
    whatsappOptIn: z.boolean().optional(),
    smsOptIn: z.boolean().optional(),
    communicationPreferences: z
      .object({
        cashback: z
          .object({
            email: z.boolean().optional(),
            whatsapp: z.boolean().optional(),
            sms: z.boolean().optional(),
          })
          .optional(),
        marketing: z
          .object({
            email: z.boolean().optional(),
            whatsapp: z.boolean().optional(),
            sms: z.boolean().optional(),
          })
          .optional(),
      })
      .optional(),
  })
  .refine(
    (v) =>
      v.name !== undefined ||
      v.email !== undefined ||
      v.phone !== undefined ||
      v.status !== undefined ||
      v.whatsappOptIn !== undefined ||
      v.smsOptIn !== undefined ||
      v.communicationPreferences !== undefined,
  );

function customerValidationErrors(issues: z.ZodIssue[]): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of issues) {
    const field = issue.path.map(String).join(".");
    if (!field || errors[field]) continue;
    if (field === "name") errors[field] = "Please enter the customer's name.";
    else if (field === "email") errors[field] = "Please enter a valid email address.";
    else if (field === "phone") errors[field] = issue.message.includes("8 to 15") ? issue.message : "Please enter a valid phone number.";
    else errors[field] = issue.message;
  }
  return errors;
}

function customerConflict(field: "email" | "phone"): ApiError {
  return field === "email"
    ? new ApiError(409, "This email address is already associated with another customer in your business. Check the existing customer record or use a different email.", "CUSTOMER_EMAIL_ALREADY_EXISTS", { field })
    : new ApiError(409, "This phone number already belongs to another customer in your business. Please use a different phone number or check the existing customer record.", "CUSTOMER_PHONE_ALREADY_EXISTS", { field });
}

async function findCustomerConflict(businessId: string, email: string, phone: string, session?: mongoose.ClientSession): Promise<"email" | "phone" | undefined> {
  let emailQuery = User.findOne().where("businessId").equals(businessId).where("role").equals(UserRole.CUSTOMER).where("email").equals(email.toLowerCase());
  let phoneQuery = User.findOne().where("businessId").equals(businessId).where("role").equals(UserRole.CUSTOMER).where("phone").equals(phone);
  if (session) { emailQuery = emailQuery.session(session); phoneQuery = phoneQuery.session(session); }
  if (await emailQuery.select("_id")) return "email";
  if (await phoneQuery.select("_id")) return "phone";
  return undefined;
}

// Standalone local MongoDB does not support transactions. Serialize fallback
// customer creation in this process and compensate if the wallet insert fails.
// Replica-set deployments continue to use the transaction path below.
const customerCreationQueues = new Map<string, Promise<void>>();

async function withCustomerCreationLock<T>(
  businessId: string,
  work: () => Promise<T>,
): Promise<T> {
  const previous = customerCreationQueues.get(businessId) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  customerCreationQueues.set(businessId, current);
  await previous;
  try {
    return await work();
  } finally {
    release();
    if (customerCreationQueues.get(businessId) === current)
      customerCreationQueues.delete(businessId);
  }
}

function transactionsUnavailable(error: unknown): boolean {
  const failure = error as { code?: number; message?: string };
  return (
    failure.code === 20 ||
    /transaction numbers are only allowed on a replica set member or mongos/i.test(
      failure.message ?? "",
    )
  );
}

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
    throw new ApiError(400, "Please correct the highlighted customer fields.", "VALIDATION_ERROR", { errors: customerValidationErrors(parsed.error.issues) });
  }
  const businessId = req.auth!.businessId!;
  const [business, entitlements] = await Promise.all([
    Business.findOne().where("_id").equals(businessId),
    getBusinessEntitlements(businessId),
  ]);
  if (!business) {
    res.status(404).json({ error: "Business not found" });
    return;
  }
  const limit = getCustomerLimit(entitlements.subscription.plan);
  const { name, email, phone, whatsappOptIn, smsOptIn } = parsed.data;
  const preferenceInput = parsed.data.communicationPreferences;
  const preferences = {
    cashback: {
      email: preferenceInput.cashback.email ?? false,
      whatsapp: preferenceInput.cashback.whatsapp ?? false,
      sms: preferenceInput.cashback.sms ?? false,
    },
    marketing: {
      email: preferenceInput.marketing.email ?? false,
      whatsapp: preferenceInput.marketing.whatsapp ?? false,
      sms: preferenceInput.marketing.sms ?? false,
    },
  };
  const cashbackWhatsApp = preferences.cashback.whatsapp || whatsappOptIn;
  const cashbackSms = preferences.cashback.sms || smsOptIn;
  const existingConflict = await findCustomerConflict(String(businessId), email, phone);
  if (existingConflict) throw customerConflict(existingConflict);
  const session = await mongoose.startSession();
  let customer: InstanceType<typeof User> | undefined;
  let quotaError:
    | { currentCustomers: number; customerLimit: number }
    | undefined;
  try {
    await session.withTransaction(async () => {
      // The business document write serializes concurrent customer-creation transactions.
      const lockedBusiness = await Business.findOne()
        .where("_id")
        .equals(businessId)
        .session(session);
      if (!lockedBusiness)
        throw Object.assign(new Error("Business not found"), { status: 404 });
      lockedBusiness.customerQuotaRevision =
        (lockedBusiness.customerQuotaRevision ?? 0) + 1;
      await lockedBusiness.save({ session });
      const currentCustomers = await User.countDocuments({
        businessId,
        role: UserRole.CUSTOMER,
      }).session(session);
      if (limit !== null && currentCustomers >= limit) {
        quotaError = { currentCustomers, customerLimit: limit };
        throw Object.assign(
          new Error(
            "You have reached the maximum number of customers allowed on your current plan.",
          ),
          { code: "CUSTOMER_LIMIT_REACHED" },
        );
      }
      const duplicateField = await findCustomerConflict(String(businessId), email, phone, session);
      if (duplicateField) throw customerConflict(duplicateField);
      const nextNumber = currentCustomers + 1;
      const customerCode = `${lockedBusiness.name}-${String(nextNumber).padStart(4, "0")}`;
      const created = await User.create(
        [
          {
            name,
            email: email.toLowerCase(),
            phone,
            whatsappOptIn: cashbackWhatsApp,
            ...(cashbackWhatsApp ? { whatsappOptInAt: new Date() } : {}),
            smsOptIn: cashbackSms,
            ...(cashbackSms ? { smsOptInAt: new Date() } : {}),
            communicationPreferences: {
              ...preferences,
              cashback: {
                ...preferences.cashback,
                whatsapp: cashbackWhatsApp,
                sms: cashbackSms,
              },
            },
            role: UserRole.CUSTOMER,
            status: "active",
            businessId: lockedBusiness._id,
            createdBy: req.auth!.userId,
            customerCode,
          },
        ],
        { session },
      );
      if (!created?.[0]) throw new Error("Customer creation failed");
      customer = created[0];
      await Wallet.create(
        [
          {
            customerId: customer._id,
            businessId: lockedBusiness._id,
            balance: 0,
          },
        ],
        { session },
      );
    });
  } catch (error) {
    if (error instanceof ApiError) throw error;
    const failure = error as {
      code?: string | number;
      status?: number;
      message?: string;
    };
    if (failure.code === "CUSTOMER_LIMIT_REACHED" && quotaError) {
      res
        .status(403)
        .json({
          success: false,
          code: "CUSTOMER_LIMIT_REACHED",
          message: failure.message,
          data: {
            plan: entitlements.subscription.plan,
            customerLimit: quotaError.customerLimit,
            currentCustomers: quotaError.currentCustomers,
            remainingCustomers: 0,
            upgradeRequired: entitlements.subscription.plan !== "business",
          },
        });
      return;
    }
    if (failure.status === 404 || failure.status === 409) {
      res
        .status(failure.status)
        .json({ success: false, error: failure.message });
      return;
    }
    if ((failure as { code?: number }).code === 11000) {
      const duplicateField = Object.keys((failure as { keyPattern?: Record<string, unknown> }).keyPattern ?? {})[0];
      if (duplicateField === "email" || duplicateField === "phone") throw customerConflict(duplicateField);
      throw new ApiError(409, "A customer record with these details already exists in this business. Check the existing record and try again.", "RESOURCE_CONFLICT");
    }
    if (transactionsUnavailable(error)) {
      try {
        customer = await withCustomerCreationLock(
          String(businessId),
          async () => {
            const currentCustomers = await User.countDocuments({
              businessId,
              role: UserRole.CUSTOMER,
            });
            if (limit !== null && currentCustomers >= limit) {
              quotaError = { currentCustomers, customerLimit: limit };
              return undefined;
            }
            const duplicateField = await findCustomerConflict(String(businessId), email, phone);
            if (duplicateField) throw customerConflict(duplicateField);
            const lockedBusiness = await Business.findOne()
              .where("_id")
              .equals(businessId)
              .select("name");
            if (!lockedBusiness)
              throw Object.assign(new Error("Business not found"), {
                status: 404,
              });
            const created = await User.create({
              name,
              email: email.toLowerCase(),
              phone,
              whatsappOptIn: cashbackWhatsApp,
              ...(cashbackWhatsApp ? { whatsappOptInAt: new Date() } : {}),
              smsOptIn: cashbackSms,
              ...(cashbackSms ? { smsOptInAt: new Date() } : {}),
              communicationPreferences: {
                ...preferences,
                cashback: {
                  ...preferences.cashback,
                  whatsapp: cashbackWhatsApp,
                  sms: cashbackSms,
                },
              },
              role: UserRole.CUSTOMER,
                status: "active",
              businessId: lockedBusiness._id,
              createdBy: req.auth!.userId,
              customerCode: `${lockedBusiness.name}-${String(currentCustomers + 1).padStart(4, "0")}`,
            });
            try {
              await Wallet.create({
                customerId: created._id,
                businessId: lockedBusiness._id,
                balance: 0,
              });
            } catch (walletError) {
              await Wallet.deleteOne({
                customerId: created._id,
                businessId: lockedBusiness._id,
              }).catch(() => undefined);
              await User.deleteOne({ _id: created._id }).catch(() => undefined);
              throw walletError;
            }
            return created;
          },
        );
        if (quotaError) {
          res
            .status(403)
            .json({
              success: false,
              code: "CUSTOMER_LIMIT_REACHED",
              message:
                "You have reached the maximum number of customers allowed on your current plan.",
              data: {
                plan: entitlements.subscription.plan,
                customerLimit: quotaError.customerLimit,
                currentCustomers: quotaError.currentCustomers,
                remainingCustomers: 0,
                upgradeRequired: entitlements.subscription.plan !== "business",
              },
            });
          return;
        }
      } catch (fallbackError) {
        if (fallbackError instanceof ApiError) throw fallbackError;
        const fallback = fallbackError as {
          status?: number;
          code?: number;
          message?: string;
        };
        if (
          fallback.status === 404 ||
          fallback.status === 409 ||
          fallback.code === 11000
        ) {
          res
            .status(fallback.status ?? 409)
            .json({
              success: false,
              error:
                fallback.code === 11000
                  ? "A customer with this email or phone number already exists in this business."
                  : fallback.message,
            });
          return;
        }
        throw fallbackError;
      }
    } else {
      throw error;
    }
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
  res.status(201).json({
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
    throw new ApiError(400, "Please correct the highlighted customer fields.", "VALIDATION_ERROR", { errors: customerValidationErrors(parsed.error.issues) });
  }
  const { customerId, ...fields } = parsed.data;
  const businessId = req.auth!.businessId!;
  for (const field of ["email", "phone"] as const) {
    if (fields[field]) {
      const value = field === "email" ? fields.email!.toLowerCase() : fields.phone!;
      const exists = await User.findOne()
        .where("businessId")
        .equals(businessId)
        .where("role")
        .equals(UserRole.CUSTOMER)
        .where(field)
        .equals(value)
        .where("_id")
        .ne(customerId);
      if (exists) {
        throw customerConflict(field);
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
  if (fields.status !== undefined) customer.status = fields.status;
  const currentPreferences = customer.communicationPreferences ?? {
    cashback: {
      email: false,
      whatsapp: customer.whatsappOptIn === true,
      sms: customer.smsOptIn === true,
    },
    marketing: { email: false, whatsapp: false, sms: false },
  };
  customer.communicationPreferences = {
    cashback: {
      ...currentPreferences.cashback,
      ...fields.communicationPreferences?.cashback,
    },
    marketing: {
      ...currentPreferences.marketing,
      ...fields.communicationPreferences?.marketing,
    },
  };
  if (fields.whatsappOptIn !== undefined)
    customer.communicationPreferences.cashback.whatsapp = fields.whatsappOptIn;
  if (fields.smsOptIn !== undefined)
    customer.communicationPreferences.cashback.sms = fields.smsOptIn;
  customer.whatsappOptIn = customer.communicationPreferences.cashback.whatsapp;
  customer.smsOptIn = customer.communicationPreferences.cashback.sms;
  customer.whatsappOptInAt = customer.whatsappOptIn
    ? (customer.whatsappOptInAt ?? new Date())
    : undefined;
  customer.smsOptInAt = customer.smsOptIn
    ? (customer.smsOptInAt ?? new Date())
    : undefined;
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
    res.json({
      message:
        "Customer archived. Their transaction history and wallet were preserved.",
    });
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
