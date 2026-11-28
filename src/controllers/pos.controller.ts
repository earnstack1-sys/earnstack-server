import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { Product } from "../models/Product.js";
import { User } from "../models/User.js";
import { POSSale } from "../models/POSSale.js";
import { Business } from "../models/Business.js";
import { Wallet } from "../models/Wallet.js";
import { ApiError } from "../utils/ApiError.js";

function scope(req: Parameters<RequestHandler>[0]) {
  if (!req.auth?.businessId || !req.auth.userId) throw new ApiError(403, "A business workspace is required", "BUSINESS_REQUIRED");
  return { businessId: req.auth.businessId, cashierId: req.auth.userId };
}

export const getPOSReceiptSettings: RequestHandler = async (req, res) => {
  const { businessId } = scope(req); const business = await Business.collection.findOne({ _id: new mongoose.Types.ObjectId(businessId) }, { projection: { name: 1, logo: 1, address: 1, city: 1, state: 1, phone: 1, email: 1, website: 1, currency: 1, posReceiptTemplate: 1 } });
  if (!business) throw new ApiError(404, "Business not found", "BUSINESS_NOT_FOUND");
  res.json({ business: { ...business, receiptTemplate: business.posReceiptTemplate ?? "classic" } });
};

export const updatePOSReceiptSettings: RequestHandler = async (req, res) => {
  const { businessId } = scope(req);
  if (req.auth?.role !== "BUSINESS_ADMIN") throw new ApiError(403, "Business administrator access is required", "BUSINESS_ADMIN_REQUIRED");
  const parsed = z.object({ template: z.enum(["classic", "modern", "elegant", "bold", "compact"]) }).safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, "Choose one of the available receipt designs", "INVALID_RECEIPT_TEMPLATE");
  await Business.updateOne({ _id: businessId }, { $set: { posReceiptTemplate: parsed.data.template } });
  res.json({ template: parsed.data.template });
};

export const listPOSSales: RequestHandler = async (req, res) => {
  const { businessId } = scope(req); const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const items = await POSSale.find({ businessId }).sort({ createdAt: -1 }).limit(limit).lean();
  res.json({ items });
};

export const getPOSSale: RequestHandler = async (req, res) => {
  const { businessId } = scope(req); const id = req.params.id;
  if (!mongoose.isValidObjectId(id)) throw new ApiError(404, "Sale not found", "POS_SALE_NOT_FOUND");
  const sale = await POSSale.findOne({ _id: id, businessId }).lean();
  if (!sale) throw new ApiError(404, "Sale not found", "POS_SALE_NOT_FOUND");
  res.json({ sale });
};

export const voidPOSSale: RequestHandler = async (req, res) => {
  const { businessId, cashierId } = scope(req); const id = req.params.id;
  if (req.auth?.role !== "BUSINESS_ADMIN") throw new ApiError(403, "Only a business administrator can void a completed sale", "POS_VOID_ADMIN_REQUIRED");
  if (!mongoose.isValidObjectId(id)) throw new ApiError(404, "Sale not found", "POS_SALE_NOT_FOUND");
  const reason = z.object({ reason: z.string().trim().min(5).max(500) }).safeParse(req.body);
  if (!reason.success) throw new ApiError(400, "Provide a reason of at least five characters", "POS_VOID_REASON_REQUIRED");
  const sale = await POSSale.findOneAndUpdate({ _id: id, businessId, status: { $ne: "voided" } }, { $set: { status: "voided", voidedAt: new Date(), voidedBy: cashierId, voidReason: reason.data.reason } }, { new: true });
  if (!sale) throw new ApiError(409, "Sale is already voided or unavailable", "POS_SALE_ALREADY_VOIDED");
  res.json({ sale });
};

export const createPOSSale: RequestHandler = async (req, res) => {
  const { businessId, cashierId } = scope(req);
  const parsed = z.object({ customerId: z.string().regex(/^[a-f\d]{24}$/i).optional(), items: z.array(z.object({ productId: z.string().regex(/^[a-f\d]{24}$/i), variantId: z.string().regex(/^[a-f\d]{24}$/i).optional(), quantity: z.number().finite().positive().max(100000), discount: z.number().finite().min(0).max(1000000).default(0) })).min(1).max(200), discount: z.number().finite().min(0).max(1000000).default(0), amountPaid: z.number().finite().min(0).max(1000000000), paymentMethod: z.enum(["cash", "bank_transfer", "card", "pos_terminal", "ussd", "mobile_money", "other"]), paymentReference: z.string().trim().max(120).optional() }).safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Check sale details", "INVALID_POS_SALE");
  const idempotencyKey = req.header("Idempotency-Key")?.trim();
  if (!idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 200) throw new ApiError(400, "A valid Idempotency-Key is required", "IDEMPOTENCY_KEY_REQUIRED");
  const duplicate = await POSSale.findOne({ businessId, idempotencyKey }); if (duplicate) { res.json({ sale: duplicate, duplicate: true }); return; }
  const productIds = [...new Set(parsed.data.items.map((i) => i.productId))];
  const products = await Product.find({ _id: { $in: productIds }, businessId, status: "active" }).lean();
  if (products.length !== productIds.length) throw new ApiError(400, "A selected product is unavailable", "POS_PRODUCT_UNAVAILABLE");
  let subtotal = 0; let lineDiscount = 0; let tax = 0;
  const items = parsed.data.items.map((line) => {
    const product = products.find((p) => String(p._id) === line.productId)!;
    const variant = line.variantId ? product.variants.find((item) => String(item._id) === line.variantId && item.status === "active") : undefined;
    if (line.variantId && !variant) throw new ApiError(400, `The selected variant for ${product.name} is unavailable`, "POS_VARIANT_UNAVAILABLE");
    if (!line.variantId && product.variants.some((item) => item.status === "active")) throw new ApiError(400, `Select a sellable variant for ${product.name}`, "POS_VARIANT_REQUIRED");
    const unitPrice = variant?.sellingPrice ?? product.sellingPrice;
    const sku = variant?.sku ?? product.sku;
    const displayName = variant ? `${product.name} · ${variant.name}` : product.name;
    const base = Math.round(unitPrice * line.quantity * 100) / 100;
    if (line.discount > base) throw new ApiError(400, `Discount exceeds the price of ${displayName}`, "INVALID_POS_DISCOUNT");
    const taxable = base - line.discount; const itemTax = Math.round(taxable * product.taxRate) / 100;
    subtotal += base; lineDiscount += line.discount; tax += itemTax;
    return { productId: product._id, ...(variant ? { variantId: variant._id, variantName: variant.name } : {}), name: displayName, sku, quantity: line.quantity, unitPrice, taxRate: product.taxRate, discount: line.discount, lineTotal: Math.round((taxable + itemTax) * 100) / 100 };
  });
  if (parsed.data.discount > subtotal - lineDiscount) throw new ApiError(400, "Sale discount exceeds the remaining subtotal", "INVALID_POS_DISCOUNT");
  const total = Math.max(0, Math.round((subtotal - lineDiscount - parsed.data.discount + tax) * 100) / 100);
  if (parsed.data.amountPaid > total && parsed.data.paymentMethod !== "cash") throw new ApiError(400, "Only cash payments can include change due", "INVALID_POS_PAYMENT");
  const customer = parsed.data.customerId ? await User.collection.findOne({ _id: new mongoose.Types.ObjectId(parsed.data.customerId), businessId: new mongoose.Types.ObjectId(businessId) }, { projection: { name: 1, email: 1, phone: 1 } }) : null;
  if (parsed.data.customerId && !customer) throw new ApiError(400, "Customer does not belong to this business", "INVALID_POS_CUSTOMER");
  const customerWallet = customer ? await Wallet.findOne().where("businessId").equals(businessId).where("customerId").equals(customer._id).select("balance").lean() : null;
  const saleNumber = `POS-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${new mongoose.Types.ObjectId().toString().slice(-6).toUpperCase()}`;
  const amountPaid = Math.min(total, parsed.data.amountPaid); const changeDue = Math.max(0, Math.round((parsed.data.amountPaid - total) * 100) / 100);
  const sale = await POSSale.create({ businessId, cashierId, idempotencyKey, saleNumber, customerId: customer?._id, customerSnapshot: customer ? { name: customer.name, email: customer.email, phone: customer.phone, cashbackBalance: Math.max(0, Number(customerWallet?.balance ?? 0)) } : undefined, items, subtotal: Math.round(subtotal * 100) / 100, discount: lineDiscount + parsed.data.discount, tax: Math.round(tax * 100) / 100, total, amountPaid, balance: Math.round((total - amountPaid) * 100) / 100, changeDue, paymentMethod: parsed.data.paymentMethod, paymentReference: parsed.data.paymentReference, status: amountPaid >= total ? "completed" : amountPaid > 0 ? "partially_paid" : "unpaid" });
  res.status(201).json({ sale });
};
