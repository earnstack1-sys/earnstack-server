import { createHash, randomBytes } from "node:crypto";
import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { ApiError } from "../utils/ApiError.js";
import { env } from "../config/env.js";
import { Invoice } from "../models/Invoice.js";
import {
  InvoicePayment,
  type InvoicePaymentRecord,
} from "../models/InvoicePayment.js";
import { PaymentTransaction } from "../models/PaymentTransaction.js";
import { PaymentAuditLog } from "../models/PaymentAuditLog.js";
import { InvoiceAudit } from "../models/InvoiceAudit.js";
import { InvoiceTemplate } from "../models/InvoiceTemplate.js";
import { SavedInvoiceItem } from "../models/SavedInvoiceItem.js";
import { Wallet } from "../models/Wallet.js";
import { Business } from "../models/Business.js";
import { User } from "../models/User.js";
import {
  calculateInvoice,
  invoiceDraftSchema,
} from "../services/invoice-calculation.service.js";
import { issueNextInvoiceNumber } from "../services/invoice-number.service.js";
import { recordInvoiceAudit } from "../services/invoice-audit.service.js";
import { renderInvoicePdf } from "../services/invoice-pdf.service.js";
import {
  builtInInvoiceTemplates,
  getBuiltInTemplate,
} from "../services/invoice-template.catalog.js";
import { logger } from "../config/logger.js";
import { getBusinessEntitlements } from "../services/subscription.service.js";
import { businessEmailFrom, escapeEmailHtml, renderEmail, sendEmail } from "../services/email.service.js";

const objectId = (id: string) => mongoose.isValidObjectId(id);
function routeId(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}
function invoiceInputMessage(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "Check the invoice details and try again.";
  const path = issue.path.map(String);
  const itemIndex = path[0] === "items" && /^\d+$/.test(path[1] ?? "")
    ? Number(path[1]) + 1
    : null;
  if (path.join(".") === "senderSnapshot.name") return "Enter your business name for the invoice.";
  if (path.join(".") === "customerSnapshot.name") return "Enter the customer name for the invoice.";
  if (itemIndex !== null && path[2] === "name") return `Add a description for invoice item ${itemIndex}.`;
  if (itemIndex !== null && path[2] === "quantity") return `Enter a quantity greater than zero for invoice item ${itemIndex}.`;
  if (itemIndex !== null && path[2] === "unitPrice") return `Enter a valid unit price for invoice item ${itemIndex}.`;
  if (path[0] === "items") return "Add at least one complete invoice item.";
  if (path[0] === "issueDate" || path[0] === "dueDate") return "Choose valid issue and due dates. The due date must be on or after the issue date.";
  if (path[0] === "templateId") return "Choose an invoice template.";
  if (issue.code === "too_small" && issue.origin === "string") return "Complete the required text fields before saving the invoice.";
  if (issue.code === "invalid_type") return "Check that all required invoice details and amounts are filled in.";
  return issue.message.startsWith("Too small:") || issue.message.startsWith("Invalid input:")
    ? "Check the invoice details and try again."
    : issue.message;
}
function invoiceFieldErrors(error: z.ZodError): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = issue.path.map(String).join(".");
    if (!field || errors[field]) continue;
    const itemIndex = issue.path[0] === "items" && /^\d+$/.test(String(issue.path[1] ?? "")) ? Number(issue.path[1]) + 1 : null;
    if (field === "senderSnapshot.name") errors[field] = "Enter your business name for the invoice.";
    else if (field === "customerSnapshot.name") errors[field] = "Enter the customer name for the invoice.";
    else if (itemIndex !== null && issue.path[2] === "name") errors[field] = `Add a description for invoice item ${itemIndex}.`;
    else if (itemIndex !== null && issue.path[2] === "quantity") errors[field] = `Enter a quantity greater than zero for invoice item ${itemIndex}.`;
    else if (itemIndex !== null && issue.path[2] === "unitPrice") errors[field] = `Enter a valid unit price for invoice item ${itemIndex}.`;
    else if (field === "items") errors[field] = "Add at least one complete invoice item.";
    else errors[field] = issue.code === "invalid_type" || issue.code === "too_small" ? `Check ${field.replace(/([A-Z])/g, " $1").toLowerCase()}.` : issue.message;
  }
  return errors;
}
function authScope(req: Parameters<RequestHandler>[0]) {
  if (!req.auth?.businessId)
    throw new ApiError(
      403,
      "A business account is required",
      "BUSINESS_REQUIRED",
    );
  return { businessId: req.auth.businessId, actorId: req.auth.userId };
}
function asPlain(invoice: any) {
  return invoice?.toObject ? invoice.toObject() : invoice;
}
async function invoicePdfData(invoice: any, businessId: string) {
  const entitlements = await getBusinessEntitlements(businessId);
  return { ...asPlain(invoice), earnStackWatermark: entitlements.isFreeTrial };
}
function immutableRevisionSnapshot(invoice: any) {
  const snapshot = asPlain(invoice);
  delete snapshot.revisionHistory;
  delete snapshot.publicTokenHash;
  delete snapshot.publicTokenHashes;
  return snapshot;
}
function applyInput(input: z.infer<typeof invoiceDraftSchema>) {
  let calculated: ReturnType<typeof calculateInvoice>;
  try {
    calculated = calculateInvoice(input);
  } catch (error) {
    if (error instanceof Error)
      throw new ApiError(400, error.message, "INVALID_INVOICE_CALCULATION");
    throw error;
  }
  if (input.paymentStatus === "unpaid" && Number(input.amountPaid ?? 0) !== 0)
    throw new ApiError(
      400,
      "An unpaid invoice cannot have an amount paid",
      "INVALID_PAYMENT_STATUS",
    );
  if (
    input.paymentStatus === "partially_paid" &&
    (calculated.amountPaid <= 0 || calculated.amountPaid >= calculated.total)
  )
    throw new ApiError(
      400,
      "Partially paid invoices need an amount paid greater than zero and below the total",
      "INVALID_PAYMENT_STATUS",
    );
  if (calculated.amountPaid > calculated.total)
    throw new ApiError(
      400,
      "Amount paid cannot exceed the invoice total",
      "INVALID_PAYMENT_AMOUNT",
    );
  return { ...input, customerId: input.customerId || undefined, ...calculated };
}
function addPublicToken(invoice: any) {
  const token = randomBytes(32).toString("base64url");
  const hash = createHash("sha256").update(token).digest("hex");
  invoice.publicTokenHashes = [
    ...(invoice.publicTokenHashes ?? []),
    hash,
  ].slice(-25);
  return token;
}
async function validateCustomer(
  input: z.infer<typeof invoiceDraftSchema>,
  businessId: string,
) {
  if (!input.customerId) return;
  const customer = await (User as mongoose.Model<any>)
    .findById(input.customerId)
    .select("_id businessId role")
    .lean();
  if (
    !customer ||
    String(customer.businessId) !== businessId ||
    customer.role !== "CUSTOMER"
  )
    throw new ApiError(
      400,
      "Selected customer does not belong to this business",
      "INVALID_CUSTOMER",
    );
}
async function getCashbackSnapshot(input: { customerId?: string; customerSnapshot?: Record<string, unknown> }, businessId: string) {
  const customerEmail = typeof input.customerSnapshot?.email === "string"
    ? input.customerSnapshot.email.trim().toLowerCase()
    : "";
  let customer: { _id: mongoose.Types.ObjectId } | null = null;
  if (input.customerId) {
    customer = await User.findOne()
      .where("_id").equals(input.customerId)
      .where("businessId").equals(businessId)
      .where("role").equals("CUSTOMER")
      .select("_id").lean();
  } else if (customerEmail) {
    customer = await User.findOne()
      .where("businessId").equals(businessId)
      .where("role").equals("CUSTOMER")
      .where("email").equals(customerEmail)
      .select("_id").lean();
  }
  if (!customer) return undefined;
  const wallet = await Wallet.findOne()
    .where("customerId").equals(customer._id)
    .where("businessId").equals(businessId)
    .select("balance updatedAt").lean();
  const business = await Business.findOne()
    .where("_id").equals(businessId)
    .select("currency").lean();
  return {
    balance: Math.max(0, Number(wallet?.balance ?? 0)),
    currency: String(business?.currency || "NGN").toUpperCase(),
    asOf: wallet?.updatedAt ?? new Date(),
  };
}
async function findInvoice(id: string, businessId: string) {
  if (!objectId(id))
    throw new ApiError(404, "Invoice not found", "INVOICE_NOT_FOUND");
  const invoice = await Invoice.findOne({ _id: id, businessId }).select(
    "+publicTokenHash +publicTokenHashes",
  );
  if (!invoice)
    throw new ApiError(404, "Invoice not found", "INVOICE_NOT_FOUND");
  return invoice;
}
function sendPdf(
  res: Parameters<RequestHandler>[1],
  buffer: Buffer,
  name: string,
) {
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `inline; filename="${name.replace(/[^a-zA-Z0-9_.-]/g, "_")}.pdf"`,
  );
  res.setHeader("Cache-Control", "private, no-store");
  res.send(buffer);
}

export const listInvoices: RequestHandler = async (req, res) => {
  const { businessId } = authScope(req);
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
  const filter: any = { businessId, documentKind: "invoice" };
  if (
    typeof req.query.status === "string" &&
    ["draft", "issued", "cancelled", "void"].includes(req.query.status)
  )
    filter.documentStatus = req.query.status;
  if (
    typeof req.query.paymentStatus === "string" &&
    ["unpaid", "partially_paid", "paid"].includes(req.query.paymentStatus)
  )
    filter.paymentStatus = req.query.paymentStatus;
  if (typeof req.query.q === "string" && req.query.q.trim()) {
    const q = req.query.q
      .trim()
      .slice(0, 80)
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.$or = [
      { invoiceNumber: { $regex: q, $options: "i" } },
      { "customerSnapshot.name": { $regex: q, $options: "i" } },
    ];
  }
  const [items, total] = await Promise.all([
    Invoice.find(filter)
      .sort({ updatedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Invoice.countDocuments(filter),
  ]);
  res.json({ items, page, limit, total, pages: Math.ceil(total / limit) });
};

export const getInvoice: RequestHandler = async (req, res) => {
  const { businessId } = authScope(req);
  const invoice = await findInvoice(routeId(req.params.id), businessId);
  const [payments, audit] = await Promise.all([
    InvoicePayment.find({
      invoiceId: invoice._id,
      businessId,
      status: "recorded",
    })
      .sort({ paidAt: -1 })
      .lean(),
    InvoiceAudit.find({ invoiceId: invoice._id, businessId })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean(),
  ]);
  const safeInvoice = asPlain(invoice);
  delete safeInvoice.publicTokenHash;
  delete safeInvoice.publicTokenHashes;
  res.json({ invoice: safeInvoice, payments, audit });
};

export const createInvoice: RequestHandler = async (req, res) => {
  const { businessId, actorId } = authScope(req);
  const parsed = invoiceDraftSchema.safeParse(req.body);
  if (!parsed.success)
    throw new ApiError(
      400,
      invoiceInputMessage(parsed.error),
      "INVALID_INVOICE",
      { errors: invoiceFieldErrors(parsed.error) },
    );
  await validateCustomer(parsed.data, businessId);
  if (!getBuiltInTemplate(parsed.data.templateId))
    throw new ApiError(400, "Unknown invoice template", "INVALID_TEMPLATE");
  if (parsed.data.dueDate < parsed.data.issueDate)
    throw new ApiError(
      400,
      "Due date cannot be before the issue date",
      "INVALID_DUE_DATE",
    );
  const invoice = await Invoice.create({
    businessId,
    ...applyInput(parsed.data),
    cashbackSnapshot: await getCashbackSnapshot(parsed.data, businessId),
    createdBy: actorId,
    updatedBy: actorId,
  });
  await recordInvoiceAudit({
    invoiceId: invoice._id,
    businessId,
    actorId,
    action: "created",
  });
  res.status(201).json({ invoice });
};

export const listQuotes: RequestHandler = async (req, res) => {
  const { businessId } = authScope(req);
  const items = await Invoice.find({ businessId, documentKind: "quote" })
    .sort({ updatedAt: -1 })
    .limit(100)
    .lean();
  res.json({ items });
};
export const acceptPublicQuote: RequestHandler = async (req, res) => {
  const token = routeId(req.params.token);
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token))
    throw new ApiError(404, "Quotation not found", "QUOTE_NOT_FOUND");
  const hash = createHash("sha256").update(token).digest("hex");
  const quote = await Invoice.findOne({
    $or: [{ publicTokenHash: hash }, { publicTokenHashes: hash }],
    documentKind: "quote",
    quoteStatus: "sent",
  });
  if (!quote) throw new ApiError(404, "Quotation not found", "QUOTE_NOT_FOUND");
  quote.quoteStatus = "approved";
  await quote.save();
  await recordInvoiceAudit({
    invoiceId: quote._id,
    businessId: quote.businessId,
    action: "quote_approved_publicly",
  });
  res.json({ accepted: true });
};
export const getPublicQuote: RequestHandler = async (req, res) => {
  const token = routeId(req.params.token);
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token))
    throw new ApiError(404, "Quotation not found", "QUOTE_NOT_FOUND");
  const hash = createHash("sha256").update(token).digest("hex");
  const quote = await Invoice.findOne({
    $and: [
      { $or: [{ publicTokenHash: hash }, { publicTokenHashes: hash }] },
      {
        $or: [
          { documentKind: "quote", quoteStatus: { $in: ["sent", "approved"] } },
          { documentKind: "invoice", quoteStatus: "converted" },
        ],
      },
    ],
  });
  if (!quote) throw new ApiError(404, "Quotation not found", "QUOTE_NOT_FOUND");
  const safe = asPlain(quote);
  delete safe.publicTokenHash;
  delete safe.publicTokenHashes;
  delete safe.revisionHistory;
  delete safe.createdBy;
  delete safe.updatedBy;
  res.json({ quote: safe });
};
export const createQuote: RequestHandler = async (req, res) => {
  const { businessId, actorId } = authScope(req);
  const parsed = invoiceDraftSchema.safeParse(req.body);
  if (!parsed.success)
    throw new ApiError(
      400,
      invoiceInputMessage(parsed.error),
      "INVALID_QUOTE",
      { errors: invoiceFieldErrors(parsed.error) },
    );
  await validateCustomer(parsed.data, businessId);
  if (parsed.data.dueDate < parsed.data.issueDate)
    throw new ApiError(
      400,
      "Quotation expiry cannot be before its issue date",
      "INVALID_DUE_DATE",
    );
  if (!getBuiltInTemplate(parsed.data.templateId))
    throw new ApiError(400, "Unknown invoice template", "INVALID_TEMPLATE");
  const invoice = await Invoice.create({
    businessId,
    ...applyInput(parsed.data),
    documentKind: "quote",
    quoteStatus: "draft",
    title: parsed.data.title === "Invoice" ? "Quotation" : parsed.data.title,
    createdBy: actorId,
    updatedBy: actorId,
  });
  await recordInvoiceAudit({
    invoiceId: invoice._id,
    businessId,
    actorId,
    action: "quote_created",
  });
  res.status(201).json({ quote: invoice });
};
export const issueQuote: RequestHandler = async (req, res) => {
  const { businessId, actorId } = authScope(req);
  const quote = await findInvoice(routeId(req.params.id), businessId);
  if (quote.documentKind !== "quote" || quote.quoteStatus !== "draft")
    throw new ApiError(
      409,
      "Only draft quotations can be sent",
      "QUOTE_NOT_DRAFT",
    );
  quote.invoiceNumber = await issueNextInvoiceNumber(
    businessId,
    new Date(),
    "QUO",
  );
  quote.documentStatus = "issued";
  quote.quoteStatus = "sent";
  quote.issuedAt = new Date();
  quote.updatedBy = new mongoose.Types.ObjectId(actorId);
  const token = addPublicToken(quote);
  await quote.save();
  await recordInvoiceAudit({
    invoiceId: quote._id,
    businessId,
    actorId,
    action: "quote_sent",
  });
  const safeQuote = asPlain(quote);
  delete safeQuote.publicTokenHash;
  delete safeQuote.publicTokenHashes;
  res.json({
    quote: safeQuote,
    url: `${env.CLIENT_APP_URL}/quote/public/${token}`,
  });
};
export const convertQuote: RequestHandler = async (req, res) => {
  const { businessId, actorId } = authScope(req);
  const quote = await findInvoice(routeId(req.params.id), businessId);
  if (quote.documentKind !== "quote" || quote.quoteStatus !== "approved")
    throw new ApiError(
      409,
      "Only approved quotations can convert to an invoice",
      "QUOTE_NOT_APPROVED",
    );
  quote.revisionHistory.push({
    revision: quote.revision,
    snapshot: immutableRevisionSnapshot(quote),
    savedAt: new Date(),
    actorId,
    reason: "Quote converted to invoice",
  });
  quote.documentKind = "invoice";
  quote.quoteStatus = "converted";
  quote.title = "Invoice";
  quote.invoiceNumber = await issueNextInvoiceNumber(businessId);
  quote.cashbackSnapshot = await getCashbackSnapshot({
    customerId: quote.customerId?.toString(),
    customerSnapshot: quote.customerSnapshot,
  }, businessId);
  quote.issuedAt = new Date();
  quote.revision += 1;
  quote.updatedBy = new mongoose.Types.ObjectId(actorId);
  await quote.save();
  await recordInvoiceAudit({
    invoiceId: quote._id,
    businessId,
    actorId,
    action: "quote_converted",
    details: { invoiceNumber: quote.invoiceNumber },
  });
  res.json({ invoice: quote });
};

export const updateInvoice: RequestHandler = async (req, res) => {
  const { businessId, actorId } = authScope(req);
  const invoice = await findInvoice(routeId(req.params.id), businessId);
  if (invoice.documentStatus !== "draft")
    throw new ApiError(
      409,
      "Issued invoices are immutable. Create a controlled revision to change this document.",
      "INVOICE_ISSUED",
    );
  const parsed = invoiceDraftSchema.safeParse(req.body);
  if (!parsed.success)
    throw new ApiError(
      400,
      invoiceInputMessage(parsed.error),
      "INVALID_INVOICE",
      { errors: invoiceFieldErrors(parsed.error) },
    );
  await validateCustomer(parsed.data, businessId);
  if (!getBuiltInTemplate(parsed.data.templateId))
    throw new ApiError(400, "Unknown invoice template", "INVALID_TEMPLATE");
  Object.assign(invoice, applyInput(parsed.data), {
    cashbackSnapshot: await getCashbackSnapshot(parsed.data, businessId),
    updatedBy: actorId,
  });
  await invoice.save();
  await recordInvoiceAudit({
    invoiceId: invoice._id,
    businessId,
    actorId,
    action: "updated",
  });
  res.json({ invoice });
};

export const deleteInvoice: RequestHandler = async (req, res) => {
  const { businessId, actorId } = authScope(req);
  const invoice = await findInvoice(routeId(req.params.id), businessId);
  if (invoice.documentStatus !== "draft")
    throw new ApiError(
      409,
      "Only draft invoices can be deleted",
      "INVOICE_NOT_DRAFT",
    );
  await invoice.deleteOne();
  await recordInvoiceAudit({
    invoiceId: invoice._id,
    businessId,
    actorId,
    action: "deleted",
  });
  res.status(204).end();
};

export const duplicateInvoice: RequestHandler = async (req, res) => {
  const { businessId, actorId } = authScope(req);
  const source = asPlain(await findInvoice(routeId(req.params.id), businessId));
  const {
    _id,
    createdAt,
    updatedAt,
    invoiceNumber,
    issuedAt,
    sentAt,
    cancelledAt,
    publicTokenHash,
    publicTokenHashes,
    revision,
    revisionHistory,
    ...copy
  } = source;
  const invoice = await Invoice.create({
    ...copy,
    cashbackSnapshot: await getCashbackSnapshot({
      customerId: copy.customerId?.toString(),
      customerSnapshot: copy.customerSnapshot,
    }, businessId),
    invoiceNumber: undefined,
    documentStatus: "draft",
    paymentStatus: "unpaid",
    amountPaid: 0,
    amountDue: copy.total,
    issuedAt: undefined,
    sentAt: undefined,
    cancelledAt: undefined,
    publicTokenHash: undefined,
    publicTokenHashes: [],
    revision: 0,
    revisionHistory: [],
    createdBy: actorId,
    updatedBy: actorId,
  });
  await recordInvoiceAudit({
    invoiceId: invoice._id,
    businessId,
    actorId,
    action: "duplicated",
    details: { sourceInvoiceId: String(_id) },
  });
  res.status(201).json({ invoice });
};

export const issueInvoice: RequestHandler = async (req, res) => {
  const { businessId, actorId } = authScope(req);
  const invoice = await findInvoice(routeId(req.params.id), businessId);
  if (invoice.documentKind !== "invoice" || invoice.documentStatus !== "draft")
    throw new ApiError(
      409,
      "Only invoice drafts can be issued here",
      "INVOICE_NOT_DRAFT",
    );
  invoice.invoiceNumber = await issueNextInvoiceNumber(businessId);
  invoice.cashbackSnapshot = await getCashbackSnapshot({
    customerId: invoice.customerId?.toString(),
    customerSnapshot: invoice.customerSnapshot,
  }, businessId);
  invoice.documentStatus = "issued";
  invoice.issuedAt = new Date();
  invoice.updatedBy = new mongoose.Types.ObjectId(actorId);
  await invoice.save();
  await recordInvoiceAudit({
    invoiceId: invoice._id,
    businessId,
    actorId,
    action: "issued",
    details: { invoiceNumber: invoice.invoiceNumber },
  });
  res.json({ invoice });
};

export const reviseInvoice: RequestHandler = async (req, res) => {
  const { businessId, actorId } = authScope(req);
  const invoice = await findInvoice(routeId(req.params.id), businessId);
  if (invoice.documentStatus !== "issued" || invoice.amountPaid > 0)
    throw new ApiError(
      409,
      "Only issued invoices with no recorded payments can be revised",
      "INVOICE_NOT_REVISIONABLE",
    );
  const parsed = invoiceDraftSchema.safeParse(req.body);
  if (!parsed.success)
    throw new ApiError(
      400,
      invoiceInputMessage(parsed.error),
      "INVALID_INVOICE",
    );
  await validateCustomer(parsed.data, businessId);
  invoice.revisionHistory.push({
    revision: invoice.revision,
    snapshot: immutableRevisionSnapshot(invoice),
    savedAt: new Date(),
    actorId,
  });
  Object.assign(invoice, applyInput(parsed.data), {
    cashbackSnapshot: await getCashbackSnapshot(parsed.data, businessId),
    revision: invoice.revision + 1,
    updatedBy: actorId,
  });
  await invoice.save();
  await recordInvoiceAudit({
    invoiceId: invoice._id,
    businessId,
    actorId,
    action: "revised",
    details: { revision: invoice.revision },
  });
  res.json({ invoice });
};

export const cancelInvoice: RequestHandler = async (req, res) => {
  const { businessId, actorId } = authScope(req);
  const invoice = await findInvoice(routeId(req.params.id), businessId);
  if (invoice.documentKind !== "invoice" || invoice.documentStatus !== "issued")
    throw new ApiError(
      409,
      "Only issued invoices can be cancelled",
      "INVOICE_NOT_ISSUED",
    );
  if (invoice.amountPaid > 0)
    throw new ApiError(
      409,
      "An invoice with recorded payments cannot be cancelled",
      "INVOICE_HAS_PAYMENTS",
    );
  const reason = z.string().trim().min(3).max(1000).safeParse(req.body?.reason);
  if (!reason.success)
    throw new ApiError(
      400,
      "A cancellation reason is required",
      "INVALID_REASON",
    );
  invoice.documentStatus = "cancelled";
  invoice.cancelledAt = new Date();
  invoice.cancelledReason = reason.data;
  invoice.updatedBy = new mongoose.Types.ObjectId(actorId);
  await invoice.save();
  await recordInvoiceAudit({
    invoiceId: invoice._id,
    businessId,
    actorId,
    action: "cancelled",
    details: { reason: reason.data },
  });
  res.json({ invoice });
};

export const recordPayment: RequestHandler = async (req, res) => {
  const { businessId, actorId } = authScope(req);
  const invoice = await findInvoice(routeId(req.params.id), businessId);
  if (
    invoice.documentKind !== "invoice" ||
    invoice.documentStatus !== "issued" ||
    invoice.amountDue <= 0
  )
    throw new ApiError(
      409,
      "This invoice cannot accept a payment",
      "INVOICE_NOT_PAYABLE",
    );
  const parsed = z
    .object({
      amount: z.number().finite().positive(),
      method: z.enum([
        "bank_transfer",
        "cash",
        "card",
        "mobile_money",
        "online",
        "other",
      ]),
      reference: z.string().trim().max(200).optional(),
      note: z.string().trim().max(1000).optional(),
      paidAt: z.coerce.date().optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    const errors = Object.fromEntries(parsed.error.issues.map((issue) => [issue.path.map(String).join(".") || "payment", issue.path[0] === "amount" ? "The payment amount must be greater than zero." : issue.path[0] === "method" ? "Choose a valid payment method." : issue.message]));
    throw new ApiError(400, "Please correct the payment details.", "INVALID_PAYMENT_AMOUNT", { errors });
  }
  if (parsed.data.amount > invoice.amountDue + 0.001)
    throw new ApiError(
      400,
      "Payment exceeds the outstanding balance",
      "PAYMENT_EXCEEDS_BALANCE",
    );
  const key = req.header("Idempotency-Key")?.trim();
  if (!key || key.length < 8 || key.length > 200)
    throw new ApiError(
      400,
      "A valid Idempotency-Key header is required",
      "IDEMPOTENCY_KEY_REQUIRED",
    );
  const idempotencyHash = createHash("sha256")
    .update(`${businessId}:${key}`)
    .digest("hex");
  const existing = await InvoicePayment.findOne({ idempotencyHash }).select(
    "+idempotencyHash",
  );
  if (existing) {
    res.json({ payment: existing, duplicate: true });
    return;
  }
  let payment: InvoicePaymentRecord | undefined;
  let updated: any = null;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const duplicate = await InvoicePayment.findOne({ idempotencyHash })
        .select("+idempotencyHash")
        .session(session);
      if (duplicate) {
        payment = duplicate;
        return;
      }
      const paidAt = parsed.data.paidAt ?? new Date();
      const central = await PaymentTransaction.create(
        [
          {
            businessId,
            reference:
              parsed.data.reference?.trim() ||
              `INV-${invoice.invoiceNumber || invoice._id}-${new mongoose.Types.ObjectId().toString().slice(-6)}`,
            amount: parsed.data.amount,
            currency: invoice.currency,
            method: parsed.data.method,
            gateway: "manual",
            sourceType: "invoice",
            sourceId: invoice._id,
            ...(invoice.customerId ? { customerId: invoice.customerId } : {}),
            status: "successful",
            verificationStatus: "verified",
            settlementStatus: "unsettled",
            transactionFee: 0,
            netAmount: parsed.data.amount,
            paidAt,
            createdBy: actorId,
            idempotencyHash,
          },
        ],
        { session },
      );
      const [created] = await InvoicePayment.create(
        [
          {
            invoiceId: invoice._id,
            paymentTransactionId: central[0]!._id,
            businessId,
            amount: parsed.data.amount,
            currency: invoice.currency,
            method: parsed.data.method,
            reference: parsed.data.reference,
            note: parsed.data.note,
            paidAt,
            recordedBy: actorId,
            idempotencyHash,
          },
        ],
        { session },
      );
      payment = created;
      updated = await Invoice.findOneAndUpdate(
        {
          _id: invoice._id,
          businessId,
          documentStatus: "issued",
          amountDue: { $gte: parsed.data.amount },
        },
        [
          {
            $set: {
              amountDue: {
                $round: [{ $subtract: ["$amountDue", parsed.data.amount] }, 2],
              },
              amountPaid: {
                $round: [{ $add: ["$amountPaid", parsed.data.amount] }, 2],
              },
            },
          },
          {
            $set: {
              paymentStatus: {
                $cond: [{ $lte: ["$amountDue", 0] }, "paid", "partially_paid"],
              },
              updatedBy: new mongoose.Types.ObjectId(actorId),
            },
          },
        ],
        { new: true, includeResultMetadata: false, session },
      );
      if (!updated)
        throw new ApiError(
          409,
          "Invoice balance changed. Reload it and retry the payment.",
          "BALANCE_CHANGED",
        );
      await PaymentAuditLog.create(
        [
          {
            businessId,
            transactionId: central[0]!._id,
            actorId,
            action: "invoice_payment_recorded",
            details: {
              invoiceId: String(invoice._id),
              method: parsed.data.method,
            },
          },
        ],
        { session },
      );
    });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      const duplicate = await InvoicePayment.findOne({
        idempotencyHash,
      }).select("+idempotencyHash");
      if (duplicate) {
        res.json({ payment: duplicate, duplicate: true });
        return;
      }
    }
    throw error;
  } finally {
    await session.endSession();
  }
  if (!payment || !updated) {
    res.json({ payment, duplicate: true });
    return;
  }
  const amountDue = updated.amountDue;
  const amountPaid = updated.amountPaid;
  const status = updated.paymentStatus;
  await recordInvoiceAudit({
    invoiceId: invoice._id,
    businessId,
    actorId,
    action: "payment_recorded",
    details: { amount: payment.amount, method: payment.method },
  });
  res
    .status(201)
    .json({ payment, amountDue, amountPaid, paymentStatus: status });
};

export const getInvoicePdf: RequestHandler = async (req, res) => {
  const { businessId } = authScope(req);
  const invoice = await findInvoice(routeId(req.params.id), businessId);
  sendPdf(
    res,
    await renderInvoicePdf(await invoicePdfData(invoice, businessId)),
    invoice.invoiceNumber || "invoice-draft",
  );
};
export const sendInvoice: RequestHandler = async (req, res) => {
  const { businessId, actorId } = authScope(req);
  const invoice = await findInvoice(routeId(req.params.id), businessId);
  if (invoice.documentKind !== "invoice" || invoice.documentStatus !== "issued")
    throw new ApiError(
      409,
      "Only issued invoices can be sent",
      "INVOICE_NOT_ISSUED",
    );
  const recipient =
    typeof invoice.customerSnapshot.email === "string"
      ? invoice.customerSnapshot.email
      : "";
  if (!recipient)
    throw new ApiError(
      400,
      "Add a customer email address before sending",
      "CUSTOMER_EMAIL_REQUIRED",
    );
  const recipientName = typeof invoice.customerSnapshot.name === "string" ? invoice.customerSnapshot.name : "Customer";
  const businessName = typeof invoice.senderSnapshot.name === "string" ? invoice.senderSnapshot.name : "Your business";
  if (!env.SENDBYTE_API_KEY)
    throw new ApiError(
      503,
      "Email delivery is not configured on the server",
      "EMAIL_NOT_CONFIGURED",
    );
  const token = addPublicToken(invoice);
  const publicUrl = `${env.CLIENT_APP_URL}/invoice/public/${token}`;
  const pdf = await renderInvoicePdf(await invoicePdfData(invoice, businessId));
  const total = new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: invoice.currency,
  }).format(invoice.amountDue);
  const subject = `${invoice.title} ${invoice.invoiceNumber} from ${businessName}`;
  const text = `Hello ${recipientName},\n\nPlease find invoice ${invoice.invoiceNumber} attached. Outstanding balance: ${total}.\nDue date: ${invoice.dueDate.toLocaleDateString("en-GB")}\nView invoice: ${publicUrl}\n\n${businessName}`;
  try {
    await sendEmail({
      from: businessEmailFrom(businessName),
      to: recipient,
      subject,
      text,
      html: renderEmail({
        title: `Invoice ${invoice.invoiceNumber}`,
        recipientName,
        businessName,
        contentHtml: `<p>Please find your invoice attached as a PDF.</p><p><strong>Outstanding balance:</strong> ${escapeEmailHtml(total)}<br><strong>Due date:</strong> ${invoice.dueDate.toLocaleDateString("en-GB")}</p>`,
        action: { label: "View invoice", url: publicUrl },
      }),
      attachments: [{
        filename: `${invoice.invoiceNumber || "invoice"}.pdf`,
        content: pdf.toString("base64"),
        content_type: "application/pdf",
      }],
    });
  } catch (error) {
    logger.error({ err: error, invoiceId: invoice._id.toString() }, "Invoice PDF email delivery failed");
    throw new ApiError(
      502,
      "Invoice email delivery failed",
      "EMAIL_DELIVERY_FAILED",
    );
  }
  invoice.sentAt = new Date();
  invoice.updatedBy = new mongoose.Types.ObjectId(actorId);
  await invoice.save();
  await recordInvoiceAudit({
    invoiceId: invoice._id,
    businessId,
    actorId,
    action: "sent",
    details: { recipient },
  });
  res.json({ sent: true, publicUrl });
};
export const previewInvoicePdf: RequestHandler = async (req, res) => {
  const { businessId } = authScope(req);
  const parsed = invoiceDraftSchema.safeParse(req.body);
  if (!parsed.success)
    throw new ApiError(
      400,
      invoiceInputMessage(parsed.error),
      "INVALID_INVOICE",
    );
  const requestedTemplate =
    typeof req.query.templateId === "string"
      ? req.query.templateId
      : parsed.data.templateId;
  if (!getBuiltInTemplate(requestedTemplate))
    throw new ApiError(400, "Unknown invoice template", "INVALID_TEMPLATE");
  const data = applyInput({ ...parsed.data, templateId: requestedTemplate });
  try {
    sendPdf(
      res,
      await renderInvoicePdf({
        ...data,
        businessId,
        earnStackWatermark: (await getBusinessEntitlements(businessId)).isFreeTrial,
        documentStatus: "draft",
        cashbackSnapshot: await getCashbackSnapshot(parsed.data, businessId),
      }),
      "invoice-preview",
    );
  } catch (error) {
    logger.error(
      { err: error, requestId: req.requestId, templateId: data.templateId },
      "Invoice PDF preview rendering failed",
    );
    const message =
      env.NODE_ENV !== "production" && error instanceof Error
        ? `Invoice preview rendering failed: ${error.message}`
        : "Invoice preview could not be rendered. Check the invoice data and template, then try again.";
    throw new ApiError(500, message, "INVOICE_PREVIEW_FAILED");
  }
};
export const listInvoiceTemplates: RequestHandler = async (req, res) => {
  const { businessId } = authScope(req);
  res.json({
    templates: builtInInvoiceTemplates,
    custom: await InvoiceTemplate.find({ businessId }).lean(),
  });
};

const savedInvoiceItemSchema = z.object({
  name: z.string().trim().min(1, "Enter an item name").max(160),
  description: z.string().trim().max(1000).optional().default(""),
  unit: z.string().trim().max(40).optional().default("unit"),
  unitPrice: z.number().finite().min(0).max(1_000_000_000),
  taxRate: z.number().finite().min(0).max(100).optional().default(0),
  taxName: z.string().trim().max(80).optional().default(""),
  discountType: z.enum(["amount", "percent"]).optional().default("amount"),
  discountValue: z.number().finite().min(0).optional().default(0),
  taxInclusive: z.boolean().optional().default(false),
});

export const listSavedInvoiceItems: RequestHandler = async (req, res) => {
  const { businessId } = authScope(req);
  const items = await SavedInvoiceItem.find({ businessId }).sort({ name: 1, createdAt: -1 }).lean();
  res.json({ items });
};

export const saveInvoiceItem: RequestHandler = async (req, res) => {
  const { businessId } = authScope(req);
  const parsed = savedInvoiceItemSchema.safeParse(req.body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const message = issue?.path[0] === "name" ? "Enter a name before saving this item." : "Check the item price, tax and discount values.";
    throw new ApiError(400, message, "INVALID_SAVED_INVOICE_ITEM");
  }
  const item = await SavedInvoiceItem.create({ businessId, ...parsed.data });
  res.status(201).json({ item });
};

export const deleteSavedInvoiceItem: RequestHandler = async (req, res) => {
  const { businessId } = authScope(req);
  const id = routeId(req.params.itemId);
  if (!objectId(id)) throw new ApiError(400, "Invalid saved item", "INVALID_SAVED_INVOICE_ITEM_ID");
  const result = await SavedInvoiceItem.deleteOne({ _id: id, businessId });
  if (result.deletedCount === 0) throw new ApiError(404, "Saved invoice item not found", "SAVED_INVOICE_ITEM_NOT_FOUND");
  res.json({ deleted: true });
};

export const uploadInvoiceAttachment: RequestHandler = async (req, res) => {
  const { businessId } = authScope(req);
  if (
    !env.CLOUDINARY_CLOUD_NAME ||
    !env.CLOUDINARY_API_KEY ||
    !env.CLOUDINARY_API_SECRET
  )
    throw new ApiError(
      503,
      "Invoice image uploads require Cloudinary credentials in the server environment",
      "CLOUDINARY_NOT_CONFIGURED",
    );
  const image = Buffer.isBuffer(req.body)
    ? (req.body as Buffer)
    : Buffer.alloc(0);
  const mimeType = req
    .header("content-type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();
  if (
    !mimeType ||
    !["image/jpeg", "image/png", "image/webp"].includes(mimeType)
  )
    throw new ApiError(
      415,
      "Choose a JPG, PNG, or WEBP image",
      "INVALID_INVOICE_IMAGE",
    );
  if (!image.length || image.length > 5 * 1024 * 1024)
    throw new ApiError(
      413,
      "Invoice images must be between 1 byte and 5 MB",
      "INVOICE_IMAGE_SIZE_INVALID",
    );
  const rawName =
    typeof req.query.filename === "string"
      ? req.query.filename
      : "invoice-image.jpg";
  const filename =
    rawName.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 180) ||
    "invoice-image.jpg";
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const folder = `invoice-attachments/${businessId}`;
  const publicId = `invoice-${randomBytes(16).toString("hex")}`;
  const transformation = "c_limit,h_1600,w_1600/q_auto/f_jpg";
  const signatureParameters = `folder=${folder}&public_id=${publicId}&timestamp=${timestamp}&transformation=${transformation}`;
  const signature = createHash("sha1")
    .update(`${signatureParameters}${env.CLOUDINARY_API_SECRET}`)
    .digest("hex");
  const uploadData = new FormData();
  uploadData.append(
    "file",
    new Blob([new Uint8Array(image)], { type: mimeType }),
    filename,
  );
  uploadData.append("api_key", env.CLOUDINARY_API_KEY);
  uploadData.append("timestamp", timestamp);
  uploadData.append("signature", signature);
  uploadData.append("folder", folder);
  uploadData.append("public_id", publicId);
  uploadData.append("transformation", transformation);
  const response = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(env.CLOUDINARY_CLOUD_NAME)}/image/upload`,
    { method: "POST", body: uploadData, signal: AbortSignal.timeout(30_000) },
  );
  const result = (await response.json().catch(() => ({}))) as {
    secure_url?: string;
    bytes?: number;
    format?: string;
    error?: { message?: string };
  };
  if (!response.ok || !result.secure_url)
    throw new ApiError(
      502,
      result.error?.message ?? "Invoice image upload failed",
      "CLOUDINARY_UPLOAD_FAILED",
    );
  res
    .status(201)
    .json({
      attachment: {
        id: publicId,
        filename,
        mimeType: "image/jpeg",
        size: result.bytes ?? image.length,
        url: result.secure_url,
        caption: "",
        displaySize: "medium",
      },
    });
};
export const createPublicLink: RequestHandler = async (req, res) => {
  const { businessId, actorId } = authScope(req);
  const invoice = await findInvoice(routeId(req.params.id), businessId);
  if (invoice.documentKind !== "invoice" || invoice.documentStatus !== "issued")
    throw new ApiError(
      409,
      "Issue the invoice before creating a public link",
      "INVOICE_NOT_ISSUED",
    );
  const token = addPublicToken(invoice);
  await invoice.save();
  await recordInvoiceAudit({
    invoiceId: invoice._id,
    businessId,
    actorId,
    action: "public_link_created",
  });
  res.json({ url: `${env.CLIENT_APP_URL}/invoice/public/${token}` });
};
async function findPublic(token: string) {
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token))
    throw new ApiError(404, "Invoice not found", "INVOICE_NOT_FOUND");
  const hash = createHash("sha256").update(token).digest("hex");
  const invoice = await Invoice.findOne({
    $or: [{ publicTokenHash: hash }, { publicTokenHashes: hash }],
    documentStatus: "issued",
    documentKind: "invoice",
  });
  if (!invoice)
    throw new ApiError(404, "Invoice not found", "INVOICE_NOT_FOUND");
  return invoice;
}
export const getPublicInvoice: RequestHandler = async (req, res) => {
  const invoice = await findPublic(routeId(req.params.token));
  const safe = asPlain(invoice);
  delete safe.publicTokenHash;
  delete safe.publicTokenHashes;
  delete safe.revisionHistory;
  delete safe.createdBy;
  delete safe.updatedBy;
  res.json({ invoice: safe });
};
export const getPublicInvoicePdf: RequestHandler = async (req, res) => {
  const invoice = await findPublic(routeId(req.params.token));
  sendPdf(
    res,
    await renderInvoicePdf(await invoicePdfData(invoice, String(invoice.businessId))),
    invoice.invoiceNumber || "invoice",
  );
};
export const getInvoicePayments: RequestHandler = async (req, res) => {
  const { businessId } = authScope(req);
  const invoice = await findInvoice(routeId(req.params.id), businessId);
  res.json({
    payments: await InvoicePayment.find({ invoiceId: invoice._id, businessId })
      .sort({ paidAt: -1 })
      .lean(),
  });
};
export const getInvoiceAudit: RequestHandler = async (req, res) => {
  const { businessId } = authScope(req);
  const invoice = await findInvoice(routeId(req.params.id), businessId);
  res.json({
    audit: await InvoiceAudit.find({ invoiceId: invoice._id, businessId })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean(),
  });
};
export const updateInvoiceReminders: RequestHandler = async (req, res) => {
  const { businessId, actorId } = authScope(req);
  const invoice = await findInvoice(routeId(req.params.id), businessId);
  if (invoice.documentStatus !== "issued" || invoice.documentKind !== "invoice")
    throw new ApiError(
      409,
      "Reminders are available for issued invoices",
      "INVOICE_NOT_ISSUED",
    );
  const parsed = z
    .object({
      enabled: z.boolean(),
      daysBefore: z.array(z.number().int().min(1).max(30)).max(5),
      overdueEnabled: z.boolean(),
    })
    .safeParse(req.body);
  if (!parsed.success)
    throw new ApiError(
      400,
      "Invalid reminder settings",
      "INVALID_REMINDER_SETTINGS",
    );
  invoice.reminderSettings = { ...parsed.data, channel: "email" };
  invoice.updatedBy = new mongoose.Types.ObjectId(actorId);
  await invoice.save();
  await recordInvoiceAudit({
    invoiceId: invoice._id,
    businessId,
    actorId,
    action: "reminders_updated",
    details: parsed.data,
  });
  res.json({ reminderSettings: invoice.reminderSettings });
};
export const getInvoiceAnalytics: RequestHandler = async (req, res) => {
  const { businessId } = authScope(req);
  const [summary] = await Invoice.aggregate([
    {
      $match: {
        businessId: new mongoose.Types.ObjectId(businessId),
        documentStatus: "issued",
      },
    },
    {
      $group: {
        _id: null,
        invoiceCount: { $sum: 1 },
        invoiced: { $sum: "$total" },
        collected: { $sum: "$amountPaid" },
        outstanding: { $sum: "$amountDue" },
        paidCount: {
          $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, 1, 0] },
        },
      },
    },
  ]);
  const monthly = await Invoice.aggregate([
    {
      $match: {
        businessId: new mongoose.Types.ObjectId(businessId),
        documentStatus: "issued",
        issuedAt: {
          $gte: new Date(
            new Date().getFullYear(),
            new Date().getMonth() - 5,
            1,
          ),
        },
      },
    },
    {
      $group: {
        _id: { $dateToString: { format: "%Y-%m", date: "$issuedAt" } },
        invoiced: { $sum: "$total" },
        collected: { $sum: "$amountPaid" },
      },
    },
    { $sort: { _id: 1 } },
  ]);
  res.json({
    summary: summary ?? {
      invoiceCount: 0,
      invoiced: 0,
      collected: 0,
      outstanding: 0,
      paidCount: 0,
    },
    monthly,
  });
};
