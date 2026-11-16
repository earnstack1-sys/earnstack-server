import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { createHash } from "node:crypto";
import { z } from "zod";
import { User, UserRole } from "../models/User.js";
import { Campaign } from "../models/Campaign.js";
import { CampaignRecipient } from "../models/CampaignRecipient.js";
import { CampaignLog } from "../models/CampaignLog.js";
import { Invoice } from "../models/Invoice.js";
import { BusinessMarketingIntegration } from "../models/BusinessMarketingIntegration.js";
import { env } from "../config/env.js";
import { ApiError } from "../utils/ApiError.js";
import { processCampaign } from "../services/campaign.service.js";

function businessScope(req: Parameters<RequestHandler>[0]) {
  if (!req.auth?.businessId || !req.auth.userId || ![UserRole.BUSINESS_ADMIN, UserRole.STAFF].includes(req.auth.role as UserRole)) throw new ApiError(403, "Business access is required");
  return { businessId: req.auth.businessId, actorId: req.auth.userId, canManage: req.auth.role === UserRole.BUSINESS_ADMIN };
}
const idSchema = z.string().regex(/^[a-fA-F0-9]{24}$/);

export const queueCampaign: RequestHandler = async (req, res) => {
  const { businessId, actorId, canManage } = businessScope(req); if (!canManage) throw new ApiError(403, "A business administrator must create campaigns");
  const parsed = z.object({ name: z.string().trim().min(2).max(160).optional(), description: z.string().trim().max(1000).optional(), objective: z.string().trim().max(60).optional(), subject: z.string().trim().min(1).max(200), html: z.string().trim().min(1).max(100_000), customerIds: z.array(idSchema).min(1).max(5000), scheduledFor: z.string().datetime({ offset: true }).optional() }).safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Campaign is invalid", "INVALID_CAMPAIGN");
  const integration = await BusinessMarketingIntegration.findOne({ businessId }).select("+emailApiKeyEncrypted").lean();
  if (!integration?.emailApiKeyEncrypted || !integration.emailSenderAddress) {
    throw new ApiError(400, "Configure your business Resend account and verified sender before creating email campaigns", "EMAIL_INTEGRATION_INCOMPLETE");
  }
  if (!env.MARKETING_CREDENTIAL_ENCRYPTION_KEY) throw new ApiError(503, "Marketing credential encryption is not configured on the server");
  const key = req.header("Idempotency-Key")?.trim(); if (!key || key.length < 8 || key.length > 200) throw new ApiError(400, "A valid Idempotency-Key header is required", "IDEMPOTENCY_KEY_REQUIRED");
  const idempotencyHash = createHash("sha256").update(`${businessId}:${key}`).digest("hex");
  const requestHash = createHash("sha256").update(JSON.stringify({ ...parsed.data, customerIds: [...new Set(parsed.data.customerIds)].sort() })).digest("hex");
  const prior = await Campaign.findOne({ businessId, idempotencyHash }).select("+requestHash");
  if (prior) { if (prior.requestHash !== requestHash) throw new ApiError(409, "Idempotency key was already used for a different campaign", "IDEMPOTENCY_KEY_REUSED"); res.json({ success: true, campaign: prior, queued: prior.totalRecipients, duplicate: true }); return; }
  const customerIds = [...new Set(parsed.data.customerIds)];
  const customers = await User.find().where("_id").in(customerIds).where("businessId").equals(businessId).where("role").equals(UserRole.CUSTOMER).where("status").equals("active").where("email").exists(true).ne("").where("emailStatus").equals("valid").select("name email").lean();
  if (!customers.length) throw new ApiError(400, "No eligible customers with a valid email address were selected", "NO_ELIGIBLE_RECIPIENTS");
  if (customers.length !== customerIds.length) throw new ApiError(400, "Some selected customers are inactive, have no usable email, or belong to another business", "INVALID_CAMPAIGN_RECIPIENTS");
  const scheduledFor = parsed.data.scheduledFor ? new Date(parsed.data.scheduledFor) : undefined;
  if (scheduledFor && scheduledFor.getTime() < Date.now() - 60_000) throw new ApiError(400, "Campaign schedule must be in the future", "INVALID_SCHEDULE");
  let campaign;
  try { campaign = await Campaign.create({ businessId, name: parsed.data.name ?? parsed.data.subject, description: parsed.data.description, objective: parsed.data.objective ?? "customer_engagement", channel: "email", subject: parsed.data.subject, html: buildCampaignTemplate(parsed.data.subject, parsed.data.html), status: scheduledFor ? "scheduled" : "pending", totalRecipients: customers.length, audienceSize: customers.length, sentCount: 0, failedCount: 0, paused: false, scheduledFor, idempotencyHash, requestHash }); }
  catch (error) { if ((error as { code?: number }).code === 11000) { const duplicate = await Campaign.findOne({ businessId, idempotencyHash }).select("+requestHash"); if (duplicate) { if (duplicate.requestHash !== requestHash) throw new ApiError(409, "Idempotency key was already used for a different campaign", "IDEMPOTENCY_KEY_REUSED"); res.json({ success: true, campaign: duplicate, queued: duplicate.totalRecipients, duplicate: true }); return; } } throw error; }
  try {
    await CampaignRecipient.insertMany(customers.map((customer) => ({ businessId, campaignId: campaign._id, customerId: customer._id, nameSnapshot: customer.name, emailSnapshot: customer.email!.toLowerCase(), status: "pending" })), { ordered: true });
  } catch (error) { await Campaign.deleteOne({ _id: campaign._id, businessId }); throw error; }
  if (!scheduledFor) void processCampaign(campaign._id.toString());
  res.status(201).json({ success: true, campaign, queued: customers.length, message: scheduledFor ? `Campaign scheduled for ${scheduledFor.toISOString()}.` : `${customers.length} recipients saved; campaign delivery started.` });
};

export const listCampaigns: RequestHandler = async (req, res) => {
  const { businessId } = businessScope(req); const page = Math.max(1, Number(req.query.page) || 1); const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
  const [items, total] = await Promise.all([Campaign.find({ businessId }).select("-html").sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(), Campaign.countDocuments({ businessId })]);
  const stats = await CampaignRecipient.aggregate([{ $match: { businessId: new mongoose.Types.ObjectId(businessId), campaignId: { $in: items.map((item) => item._id) } } }, { $group: { _id: { campaignId: "$campaignId", status: "$status" }, count: { $sum: 1 } } }]);
  res.json({ items: items.map((item) => ({ ...item, recipientStats: Object.fromEntries(stats.filter((s) => String(s._id.campaignId) === String(item._id)).map((s) => [s._id.status, s.count])) })), page, limit, total, pages: Math.ceil(total / limit) });
};

export const getCampaignRecipients: RequestHandler = async (req, res) => {
  const { businessId } = businessScope(req); const id = req.params.id as string; if (!idSchema.safeParse(id).success) throw new ApiError(404, "Campaign not found");
  const campaign = await Campaign.findOne({ _id: id, businessId }).select("-html").lean(); if (!campaign) throw new ApiError(404, "Campaign not found");
  const page = Math.max(1, Number(req.query.page) || 1); const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const [items, total, grouped] = await Promise.all([CampaignRecipient.find({ campaignId: campaign._id, businessId }).sort({ createdAt: 1 }).skip((page - 1) * limit).limit(limit).lean(), CampaignRecipient.countDocuments({ campaignId: campaign._id, businessId }), CampaignRecipient.aggregate([{ $match: { campaignId: campaign._id, businessId: new mongoose.Types.ObjectId(businessId) } }, { $group: { _id: "$status", count: { $sum: 1 } } }])]);
  res.json({ campaign, items, page, limit, total, pages: Math.ceil(total / limit), recipientStats: Object.fromEntries(grouped.map((g) => [g._id, g.count])) });
};

export const getMarketingSegments: RequestHandler = async (req, res) => {
  const { businessId } = businessScope(req); const now = new Date(); const thirtyDays = new Date(now.getTime() - 30 * 86400_000); const ninetyDays = new Date(now.getTime() - 90 * 86400_000);
  const purchasers = await Invoice.aggregate([{ $match: { businessId: new mongoose.Types.ObjectId(businessId), documentKind: "invoice", documentStatus: "issued", customerId: { $exists: true } } }, { $group: { _id: "$customerId", lastPurchase: { $max: "$issuedAt" }, purchaseCount: { $sum: 1 }, spend: { $sum: "$total" } } }]);
  const latest = new Map(purchasers.map((p) => [String(p._id), p]));
  const [all, recent, inactive, repeat, customerDocs] = await Promise.all([
    User.countDocuments().where("businessId").equals(businessId).where("role").equals(UserRole.CUSTOMER).where("status").equals("active").where("email").exists(true).ne("").where("emailStatus").equals("valid"),
    User.countDocuments().where("businessId").equals(businessId).where("role").equals(UserRole.CUSTOMER).where("status").equals("active").where("email").exists(true).ne("").where("emailStatus").equals("valid").where("createdAt").gte(thirtyDays.getTime()),
    User.countDocuments().where("businessId").equals(businessId).where("role").equals(UserRole.CUSTOMER).where("status").equals("active").where("email").exists(true).ne("").where("emailStatus").equals("valid").where("_id").in(purchasers.filter((p) => p.lastPurchase && new Date(p.lastPurchase) < ninetyDays).map((p) => p._id)),
    User.countDocuments().where("businessId").equals(businessId).where("role").equals(UserRole.CUSTOMER).where("status").equals("active").where("email").exists(true).ne("").where("emailStatus").equals("valid").where("_id").in(purchasers.filter((p) => p.purchaseCount > 1).map((p) => p._id)),
    User.find().where("businessId").equals(businessId).where("role").equals(UserRole.CUSTOMER).where("status").equals("active").where("email").exists(true).ne("").where("emailStatus").equals("valid").select("name email createdAt").sort({ createdAt: -1 }).limit(5000).lean(),
  ]);
  const selectedSegment = typeof req.query.segment === "string" ? req.query.segment : "all";
  const customers = customerDocs.filter((customer) => {
    const purchase = latest.get(String(customer._id));
    if (selectedSegment === "new_30d") return customer.createdAt >= thirtyDays;
    if (selectedSegment === "inactive_90d") return Boolean(purchase?.lastPurchase && new Date(purchase.lastPurchase) < ninetyDays);
    if (selectedSegment === "repeat") return Boolean(purchase && purchase.purchaseCount > 1);
    return selectedSegment === "all";
  }).map((customer) => ({ ...customer, lastPurchaseAt: latest.get(String(customer._id))?.lastPurchase, purchaseCount: latest.get(String(customer._id))?.purchaseCount ?? 0, lifetimeInvoiceValue: latest.get(String(customer._id))?.spend ?? 0 }));
  if (!(["all", "new_30d", "inactive_90d", "repeat"] as string[]).includes(selectedSegment)) throw new ApiError(400, "Unknown customer segment", "INVALID_SEGMENT");
  res.json({ segments: [{ id: "all", name: "All eligible customers", count: all }, { id: "new_30d", name: "New in the last 30 days", count: recent }, { id: "repeat", name: "Repeat invoice customers", count: repeat }, { id: "inactive_90d", name: "No invoice purchase in 90+ days", count: inactive }], selected: selectedSegment, customers });
};

export const getMarketingOverview: RequestHandler = async (req, res) => {
  const { businessId } = businessScope(req); const from = typeof req.query.from === "string" ? new Date(req.query.from) : new Date(new Date().getFullYear(), new Date().getMonth(), 1); const to = typeof req.query.to === "string" ? new Date(req.query.to) : new Date();
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw new ApiError(400, "Invalid date range");
  const scope = { businessId, createdAt: { $gte: from, $lte: to } };
  const [campaigns, recipientStats, audience, invoices] = await Promise.all([
    Campaign.aggregate([{ $match: scope }, { $group: { _id: "$status", count: { $sum: 1 } } }]),
    CampaignRecipient.aggregate([{ $match: { businessId: new mongoose.Types.ObjectId(businessId), createdAt: { $gte: from, $lte: to } } }, { $group: { _id: "$status", count: { $sum: 1 } } }]),
    User.countDocuments({ businessId, role: UserRole.CUSTOMER, status: "active" }),
    Invoice.aggregate([{ $match: { businessId: new mongoose.Types.ObjectId(businessId), documentKind: "invoice", documentStatus: "issued", issuedAt: { $gte: from, $lte: to } } }, { $group: { _id: null, invoiceRevenue: { $sum: "$total" }, newCustomers: { $addToSet: "$customerId" } } }]),
  ]);
  const recipients = Object.fromEntries(recipientStats.map((x) => [x._id, x.count])) as Record<string, number>;
  res.json({ from, to, activeCustomers: audience, campaigns: Object.fromEntries(campaigns.map((x) => [x._id, x.count])), recipients: { ...recipients, sentTotal: (recipients.sent ?? 0) + (recipients.delivered ?? 0) + (recipients.bounced ?? 0) + (recipients.complaint ?? 0) }, issuedInvoiceValue: invoices[0]?.invoiceRevenue ?? 0, newInvoicedCustomers: invoices[0]?.newCustomers?.filter(Boolean).length ?? 0 });
};

function buildCampaignTemplate(subject: string, content: string): string {
  const safeSubject = escapeHtml(subject);
  const safeContent = content.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>").replace(/\n\n/g, "</p><p>").replace(/\n/g, "<br>");
  return `<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeSubject}</title></head><body style="margin:0;padding:24px;background:#f4f4f4;font-family:Arial,sans-serif"><table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center"><table width="600" cellpadding="0" cellspacing="0" style="max-width:100%;background:#fff;border-radius:8px;overflow:hidden"><tr><td style="background:#FE5D05;padding:20px;text-align:center;color:white"><h1 style="margin:0;font-size:20px">Earnstack</h1></td></tr><tr><td style="padding:30px;color:#333;line-height:1.6;font-size:15px"><p>${safeContent}</p></td></tr></table></td></tr></table></body></html>`;
}
function escapeHtml(value: string): string { return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!); }
