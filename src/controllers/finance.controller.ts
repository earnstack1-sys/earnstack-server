import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { createHash } from "node:crypto";
import { z } from "zod";
import { ApiError } from "../utils/ApiError.js";
import { ChartOfAccount } from "../models/ChartOfAccount.js";
import { Expense } from "../models/Expense.js";
import { ExpensePayment } from "../models/ExpensePayment.js";
import { FinancialAccount } from "../models/FinancialAccount.js";
import { FinancialAttachment } from "../models/FinancialAttachment.js";
import { FinancialCategory } from "../models/FinancialCategory.js";
import { FinancialSettings } from "../models/FinancialSettings.js";
import { IncomeRecord } from "../models/IncomeRecord.js";
import { JournalEntry } from "../models/JournalEntry.js";
import { User } from "../models/User.js";
import { UserRole } from "../models/User.js";
import { createPostedJournal, ensureFinanceFoundation, hashIdempotency, postReversal } from "../services/finance.service.js";

function scope(req: Parameters<RequestHandler>[0]) {
  if (!req.auth?.userId || !req.auth.businessId || req.auth.role !== UserRole.BUSINESS_ADMIN) throw new ApiError(403, "Business administrator access is required", "BUSINESS_REQUIRED");
  return { businessId: req.auth.businessId, actorId: req.auth.userId, isAdmin: true };
}
function routeId(value: string | string[] | undefined) { return Array.isArray(value) ? value[0] ?? "" : value ?? ""; }
function requireAdmin(isAdmin: boolean) { if (!isAdmin) throw new ApiError(403, "A business administrator must approve this financial action", "FINANCE_ADMIN_REQUIRED"); }
async function setup(businessId: string, actorId: string) { return ensureFinanceFoundation(businessId, actorId); }
function reference(prefix: string) { return `${prefix}-${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}-${new mongoose.Types.ObjectId().toString().slice(-6).toUpperCase()}`; }
async function accountOfType(businessId: string, type: string, code?: string) {
  const query: Record<string, unknown> = { businessId, type, status: "active" };
  if (code) query.code = code;
  const account = await ChartOfAccount.findOne(query).sort({ code: 1 });
  if (!account) throw new ApiError(500, "The required default ledger account is missing", "FINANCE_ACCOUNT_SETUP_REQUIRED");
  return String(account._id);
}
const objectId = z.string().regex(/^[a-fA-F0-9]{24}$/);
const currency = z.string().regex(/^[A-Za-z]{3}$/).transform((value) => value.toUpperCase());

export const getFinanceSettings: RequestHandler = async (req, res) => { const { businessId, actorId } = scope(req); const settings = await setup(businessId, actorId); res.json({ settings }); };
export const updateFinanceSettings: RequestHandler = async (req, res) => {
  const { businessId, actorId, isAdmin } = scope(req); requireAdmin(isAdmin); await setup(businessId, actorId);
  const parsed = z.object({ accountingBasis: z.enum(["cash", "accrual"]), baseCurrency: currency }).safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid finance settings", "INVALID_FINANCE_SETTINGS");
  const current = await FinancialSettings.findOne({ businessId });
  if (current && (current.accountingBasis !== parsed.data.accountingBasis || current.baseCurrency !== parsed.data.baseCurrency)) {
    const [accounts, expenses, incomes, postedJournal] = await Promise.all([FinancialAccount.exists({ businessId }), Expense.exists({ businessId }), IncomeRecord.exists({ businessId }), JournalEntry.exists({ businessId, status: "posted" })]);
    if (current.hasPostedHistory || accounts || expenses || incomes || postedJournal) throw new ApiError(409, "Accounting basis and base currency are locked after financial records have been created", "FINANCIAL_SETTINGS_LOCKED");
  }
  const settings = await FinancialSettings.findOneAndUpdate({ businessId }, { $set: parsed.data }, { new: true }); res.json({ settings });
};

export const listFinanceCategories: RequestHandler = async (req, res) => { const { businessId, actorId } = scope(req); await setup(businessId, actorId); const kind = req.query.kind === "income" ? "income" : "expense"; const items = await FinancialCategory.find({ businessId, kind, status: "active" }).sort({ name: 1 }).lean(); res.json({ items }); };
export const createFinanceCategory: RequestHandler = async (req, res) => {
  const { businessId, actorId, isAdmin } = scope(req); requireAdmin(isAdmin); await setup(businessId, actorId);
  const parsed = z.object({ name: z.string().trim().min(2).max(100), kind: z.enum(["expense", "income"]), parentId: objectId.optional() }).safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid category", "INVALID_CATEGORY");
  if (parsed.data.parentId && !await FinancialCategory.exists({ _id: parsed.data.parentId, businessId, kind: parsed.data.kind, status: "active" })) throw new ApiError(400, "Parent category is invalid", "INVALID_PARENT_CATEGORY");
  try { const category = await FinancialCategory.create({ ...parsed.data, businessId, createdBy: actorId }); res.status(201).json({ category }); } catch (error) { if ((error as { code?: number }).code === 11000) throw new ApiError(409, "Category name already exists", "DUPLICATE_CATEGORY"); throw error; }
};

export const listChartOfAccounts: RequestHandler = async (req, res) => { const { businessId, actorId, isAdmin } = scope(req); requireAdmin(isAdmin); await setup(businessId, actorId); res.json({ items: await ChartOfAccount.find({ businessId, status: "active" }).sort({ code: 1 }).lean() }); };
export const createChartOfAccount: RequestHandler = async (req, res) => {
  const { businessId, actorId, isAdmin } = scope(req); requireAdmin(isAdmin); await setup(businessId, actorId);
  const parsed = z.object({ code: z.string().trim().min(2).max(20), name: z.string().trim().min(2).max(120), type: z.enum(["asset", "liability", "equity", "revenue", "cost_of_goods_sold", "expense", "other_income", "other_expense"]), description: z.string().trim().max(500).optional(), parentId: objectId.optional() }).safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid account", "INVALID_CHART_ACCOUNT");
  if (parsed.data.parentId && !await ChartOfAccount.exists({ _id: parsed.data.parentId, businessId, status: "active" })) throw new ApiError(400, "Parent account is invalid", "INVALID_PARENT_ACCOUNT");
  try { const account = await ChartOfAccount.create({ ...parsed.data, businessId, createdBy: actorId, isSystem: false }); res.status(201).json({ account }); } catch (error) { if ((error as { code?: number }).code === 11000) throw new ApiError(409, "Account code already exists", "DUPLICATE_ACCOUNT_CODE"); throw error; }
};

export const listFinancialAccounts: RequestHandler = async (req, res) => {
  const { businessId, actorId, isAdmin } = scope(req); requireAdmin(isAdmin); await setup(businessId, actorId);
  const accounts = await FinancialAccount.find({ businessId, status: "active" }).populate("chartAccountId", "code name type").sort({ name: 1 }).lean();
  const ids = accounts.map((account) => account._id);
  const balances = await JournalEntry.aggregate([{ $match: { businessId: new mongoose.Types.ObjectId(businessId), status: "posted", "lines.financialAccountId": { $in: ids } } }, { $unwind: "$lines" }, { $match: { "lines.financialAccountId": { $in: ids } } }, { $group: { _id: "$lines.financialAccountId", balance: { $sum: { $subtract: ["$lines.debit", "$lines.credit"] } } } }]);
  const balanceByAccount = new Map(balances.map((row) => [String(row._id), row.balance]));
  res.json({ items: accounts.map((account) => ({ ...account, currentBalance: Math.round((balanceByAccount.get(String(account._id)) ?? 0) * 100) / 100 })) });
};
export const createFinancialAccount: RequestHandler = async (req, res) => {
  const { businessId, actorId, isAdmin } = scope(req); requireAdmin(isAdmin); const settings = await setup(businessId, actorId);
  const parsed = z.object({ name: z.string().trim().min(2).max(120), type: z.enum(["cash", "bank", "mobile_money", "payment_gateway", "wallet", "other"]), providerName: z.string().trim().max(120).optional(), accountIdentifier: z.string().trim().max(120).optional(), currency, notes: z.string().trim().max(1000).optional() }).safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid financial account", "INVALID_FINANCIAL_ACCOUNT");
  if (parsed.data.currency !== settings?.baseCurrency) throw new ApiError(422, "Foreign-currency accounts are not enabled in this phase; use the configured base currency", "MULTICURRENCY_NOT_ENABLED");
  const leaf = await ChartOfAccount.create({ businessId, code: `FA-${new mongoose.Types.ObjectId().toString().slice(-8).toUpperCase()}`, name: parsed.data.name, type: "asset", description: "Financial account ledger", isSystem: true, createdBy: actorId });
  try {
    const account = await FinancialAccount.create({ businessId, name: parsed.data.name, type: parsed.data.type, providerName: parsed.data.providerName, identifierLast4: parsed.data.accountIdentifier?.slice(-4), currency: parsed.data.currency, chartAccountId: leaf._id, notes: parsed.data.notes, createdBy: actorId });
    res.status(201).json({ account: { ...account.toObject(), currentBalance: 0 } });
  } catch (error) { await ChartOfAccount.deleteOne({ _id: leaf._id, businessId }); if ((error as { code?: number }).code === 11000) throw new ApiError(409, "Financial account name already exists", "DUPLICATE_FINANCIAL_ACCOUNT"); throw error; }
};
export const recordAccountOpeningBalance: RequestHandler = async (req, res) => {
  const { businessId, actorId, isAdmin } = scope(req); requireAdmin(isAdmin); await setup(businessId, actorId);
  const accountId = routeId(req.params.id); if (!mongoose.isValidObjectId(accountId)) throw new ApiError(404, "Financial account not found", "ACCOUNT_NOT_FOUND");
  const parsed = z.object({ amount: z.number().finite().positive(), date: z.coerce.date(), reason: z.string().trim().min(3).max(300) }).safeParse(req.body); if (!parsed.success) throw new ApiError(400, "Enter a valid positive opening balance", "INVALID_OPENING_BALANCE");
  const account = await FinancialAccount.findOne({ _id: accountId, businessId, status: "active" }); if (!account) throw new ApiError(404, "Financial account not found", "ACCOUNT_NOT_FOUND");
  const prior = await JournalEntry.findOne({ businessId, sourceModule: "account_opening", sourceRecord: accountId, status: "posted" }); if (prior) { const sameAmount = prior.lines.some((line) => String(line.financialAccountId) === accountId && line.debit === parsed.data.amount); if (!sameAmount) throw new ApiError(409, "A different opening balance has already been recorded; reverse it before correcting", "OPENING_BALANCE_ALREADY_RECORDED"); await FinancialAccount.updateOne({ _id: accountId, businessId }, { $set: { openingBalancePosted: true } }); res.json({ journal: prior, duplicate: true }); return; }
  const equityId = await accountOfType(businessId, "equity", "3000");
  const journal = await createPostedJournal({ businessId, actorId, reference: reference("OPEN"), date: parsed.data.date, description: parsed.data.reason, sourceModule: "account_opening", sourceRecord: accountId, currency: account.currency, lines: [{ accountId: String(account.chartAccountId), financialAccountId: accountId, debit: parsed.data.amount, credit: 0 }, { accountId: equityId, debit: 0, credit: parsed.data.amount }] });
  await FinancialAccount.updateOne({ _id: accountId, businessId }, { $set: { openingBalancePosted: true } }); await FinancialSettings.updateOne({ businessId }, { $set: { hasPostedHistory: true } }); res.status(201).json({ journal });
};
export const transferFinancialAccount: RequestHandler = async (req, res) => {
  const { businessId, actorId, isAdmin } = scope(req); requireAdmin(isAdmin);
  const parsed = z.object({ sourceAccountId: objectId, destinationAccountId: objectId, amount: z.number().finite().positive().max(1_000_000_000), date: z.coerce.date().optional(), reason: z.string().trim().min(3).max(300) }).safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid transfer", "INVALID_ACCOUNT_TRANSFER");
  if (parsed.data.sourceAccountId === parsed.data.destinationAccountId) throw new ApiError(400, "Choose two different accounts", "SAME_TRANSFER_ACCOUNT");
  const key = req.header("Idempotency-Key")?.trim(); if (!key || key.length < 8 || key.length > 200) throw new ApiError(400, "Idempotency-Key is required", "IDEMPOTENCY_KEY_REQUIRED");
  const sourceRecord = hashIdempotency(businessId, key);
  const expected = await JournalEntry.findOne({ businessId, sourceModule: "account_transfer", sourceRecord, status: "posted" });
  if (expected) {
    const same = expected.description === parsed.data.reason && (!parsed.data.date || expected.transactionDate.getTime() === parsed.data.date.getTime()) && expected.lines.some((line) => String(line.financialAccountId) === parsed.data.destinationAccountId && line.debit === parsed.data.amount) && expected.lines.some((line) => String(line.financialAccountId) === parsed.data.sourceAccountId && line.credit === parsed.data.amount);
    if (!same) throw new ApiError(409, "Idempotency-Key was already used for another transfer", "IDEMPOTENCY_KEY_REUSED");
    res.json({ journal: expected, duplicate: true }); return;
  }
  const session = await mongoose.startSession();
  try {
    let journal: mongoose.Types.ObjectId | undefined;
    await session.withTransaction(async () => {
      const ids = [parsed.data.sourceAccountId, parsed.data.destinationAccountId];
      const accounts = await FinancialAccount.find({ _id: { $in: ids }, businessId, status: "active" }).session(session);
      const source = accounts.find((account) => String(account._id) === parsed.data.sourceAccountId), destination = accounts.find((account) => String(account._id) === parsed.data.destinationAccountId);
      if (!source || !destination) throw new ApiError(404, "Transfer account not found", "ACCOUNT_NOT_FOUND");
      if (source.currency !== destination.currency) throw new ApiError(422, "Transfers between different currencies are not enabled", "TRANSFER_CURRENCY_MISMATCH");
      const balanceRows = await JournalEntry.aggregate([{ $match: { businessId: new mongoose.Types.ObjectId(businessId), status: "posted", "lines.financialAccountId": source._id } }, { $unwind: "$lines" }, { $match: { "lines.financialAccountId": source._id } }, { $group: { _id: null, balance: { $sum: { $subtract: ["$lines.debit", "$lines.credit"] } } } }]).session(session);
      if ((balanceRows[0]?.balance ?? 0) + 0.001 < parsed.data.amount) throw new ApiError(409, "The source account does not have enough available balance", "INSUFFICIENT_ACCOUNT_BALANCE");
      const sourceLock = await FinancialAccount.updateOne({ _id: source._id, businessId, $or: [{ version: source.version }, { version: { $exists: false } }] }, { $inc: { version: 1 } }, { session });
      const destinationLock = await FinancialAccount.updateOne({ _id: destination._id, businessId, $or: [{ version: destination.version }, { version: { $exists: false } }] }, { $inc: { version: 1 } }, { session });
      if (sourceLock.modifiedCount !== 1 || destinationLock.modifiedCount !== 1) throw new ApiError(409, "Account changed during transfer; retry with the same Idempotency-Key", "ACCOUNT_BALANCE_CHANGED");
      const posted = await createPostedJournal({ businessId, actorId, reference: reference("TRF"), date: parsed.data.date ?? new Date(), description: parsed.data.reason, sourceModule: "account_transfer", sourceRecord, currency: source.currency, lines: [{ accountId: String(destination.chartAccountId), financialAccountId: String(destination._id), debit: parsed.data.amount, credit: 0 }, { accountId: String(source.chartAccountId), financialAccountId: String(source._id), debit: 0, credit: parsed.data.amount }], session });
      journal = posted._id;
    });
    const posted = journal ? await JournalEntry.findOne({ _id: journal, businessId }) : await JournalEntry.findOne({ businessId, sourceModule: "account_transfer", sourceRecord, status: "posted" });
    if (!posted) throw new ApiError(500, "Transfer journal entry was not committed", "TRANSFER_POSTING_FAILED");
    res.status(201).json({ journal: posted, duplicate: false });
  } catch (error) {
    const duplicate = await JournalEntry.findOne({ businessId, sourceModule: "account_transfer", sourceRecord, status: "posted" });
    if (duplicate) { res.json({ journal: duplicate, duplicate: true }); return; }
    throw error;
  } finally { await session.endSession(); }
};

export const listExpenses: RequestHandler = async (req, res) => {
  const { businessId, actorId } = scope(req); await setup(businessId, actorId); const page = Math.max(1, Number(req.query.page) || 1), limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
  const filter: Record<string, unknown> = { businessId }; if (typeof req.query.status === "string") filter.status = req.query.status; if (typeof req.query.categoryId === "string" && mongoose.isValidObjectId(req.query.categoryId)) filter.categoryId = req.query.categoryId;
  const andFilters: Record<string, unknown>[] = [];
  if (req.auth?.role === "STAFF" && req.auth.staffRole !== "ADMIN") andFilters.push({ $or: [{ createdBy: actorId }, { responsibleUserId: actorId }] });
  if (typeof req.query.q === "string" && req.query.q.trim()) { const safeQuery = req.query.q.trim().slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); andFilters.push({ $or: [{ title: { $regex: safeQuery, $options: "i" } }, { reference: { $regex: safeQuery, $options: "i" } }] }); }
  if (andFilters.length) filter.$and = andFilters;
  const [items, total] = await Promise.all([Expense.find(filter).populate("categoryId", "name").sort({ expenseDate: -1 }).skip((page - 1) * limit).limit(limit).lean(), Expense.countDocuments(filter)]);
  const payments = await ExpensePayment.aggregate([{ $match: { businessId: new mongoose.Types.ObjectId(businessId), status: "posted", expenseId: { $in: items.map((item) => item._id) } } }, { $group: { _id: "$expenseId", paid: { $sum: "$amount" } } }]); const paidByExpense = new Map(payments.map((payment) => [String(payment._id), payment.paid])); const now = new Date();
  res.json({ items: items.map((item) => { const amountPaid = paidByExpense.get(String(item._id)) ?? 0; const outstandingAmount = Math.max(0, item.amount + item.taxAmount - amountPaid); const paymentStatus = item.status !== "approved" ? item.status : outstandingAmount <= 0 ? "paid" : item.dueDate && item.dueDate < now ? "overdue" : amountPaid > 0 ? "partially_paid" : "unpaid"; return { ...item, amountPaid, outstandingAmount, paymentStatus }; }), page, limit, total, pages: Math.ceil(total / limit) });
};
export const getExpense: RequestHandler = async (req, res) => { const { businessId, actorId } = scope(req); await setup(businessId, actorId); const id = routeId(req.params.id); if (!mongoose.isValidObjectId(id)) throw new ApiError(404, "Expense not found", "EXPENSE_NOT_FOUND"); const access: Record<string, unknown> = { _id: id, businessId }; if (req.auth?.role === "STAFF" && req.auth.staffRole !== "ADMIN") access.$or = [{ createdBy: actorId }, { responsibleUserId: actorId }]; const expense = await Expense.findOne(access).populate("categoryId", "name").populate("createdBy", "name").populate("approvedBy", "name").lean(); if (!expense) throw new ApiError(404, "Expense not found", "EXPENSE_NOT_FOUND"); res.json({ expense }); };
export const uploadExpenseAttachment: RequestHandler = async (req, res) => {
  const { businessId, actorId } = scope(req); const expenseId = routeId(req.params.id); if (!mongoose.isValidObjectId(expenseId)) throw new ApiError(404, "Expense not found", "EXPENSE_NOT_FOUND");
  const access: Record<string, unknown> = { _id: expenseId, businessId, status: { $in: ["draft", "pending_approval", "approved"] } }; if (req.auth?.role === "STAFF" && req.auth.staffRole !== "ADMIN") access.$or = [{ createdBy: actorId }, { responsibleUserId: actorId }];
  const expense = await Expense.findOne(access); if (!expense) throw new ApiError(404, "Expense not found or unavailable", "EXPENSE_NOT_FOUND");
  const mimeType = req.header("Content-Type")?.split(";")[0]?.trim().toLowerCase(); if (!mimeType || !["application/pdf", "image/jpeg", "image/png"].includes(mimeType)) throw new ApiError(415, "Only PDF, JPG, and PNG attachments are supported", "INVALID_ATTACHMENT_TYPE"); const validMimeType = mimeType as "application/pdf" | "image/jpeg" | "image/png";
  if (!Buffer.isBuffer(req.body) || req.body.length < 1 || req.body.length > 10 * 1024 * 1024) throw new ApiError(413, "Attachment must be between 1 byte and 10 MB", "ATTACHMENT_SIZE_LIMIT");
  const validSignature = mimeType === "application/pdf" ? req.body.subarray(0, 5).toString("ascii") === "%PDF-" : mimeType === "image/jpeg" ? req.body[0] === 0xff && req.body[1] === 0xd8 && req.body[2] === 0xff : req.body.subarray(0, 8).toString("hex") === "89504e470d0a1a0a";
  if (!validSignature) throw new ApiError(415, "File content does not match its declared type", "INVALID_ATTACHMENT_CONTENT");
  if (expense.attachments.length >= 20) throw new ApiError(409, "An expense can contain at most 20 attachments", "ATTACHMENT_LIMIT_REACHED");
  const rawName = req.header("X-File-Name") ?? "receipt"; let fileName = rawName; try { fileName = decodeURIComponent(rawName); } catch { /* Keep a safe fallback name. */ }
  fileName = fileName.replace(/[\\/\r\n\0]/g, "_").slice(0, 180) || "receipt";
  const sha256 = createHash("sha256").update(req.body).digest("hex");
  let attachment = await FinancialAttachment.findOne({ businessId, expenseId, sha256 });
  if (!attachment) {
    try { attachment = await FinancialAttachment.create({ businessId, expenseId, fileName, mimeType: validMimeType, size: req.body.length, sha256, data: req.body, uploadedBy: actorId }); }
    catch (error) { if ((error as { code?: number }).code !== 11000) throw error; attachment = await FinancialAttachment.findOne({ businessId, expenseId, sha256 }); }
  }
  if (!attachment) throw new ApiError(500, "Attachment could not be saved", "ATTACHMENT_SAVE_FAILED");
  if (!expense.attachments.some((item) => item.storageKey === String(attachment!._id))) { expense.attachments.push({ storageKey: String(attachment._id), fileName: attachment.fileName, mimeType: attachment.mimeType, size: attachment.size }); await expense.save(); }
  res.status(201).json({ attachment: { _id: attachment._id, fileName, mimeType, size: req.body.length } });
};
export const downloadExpenseAttachment: RequestHandler = async (req, res) => {
  const { businessId, actorId } = scope(req); const expenseId = routeId(req.params.id), attachmentId = routeId(req.params.attachmentId); if (!mongoose.isValidObjectId(expenseId) || !mongoose.isValidObjectId(attachmentId)) throw new ApiError(404, "Attachment not found", "ATTACHMENT_NOT_FOUND");
  const access: Record<string, unknown> = { _id: expenseId, businessId }; if (req.auth?.role === "STAFF" && req.auth.staffRole !== "ADMIN") access.$or = [{ createdBy: actorId }, { responsibleUserId: actorId }];
  if (!await Expense.exists(access)) throw new ApiError(404, "Attachment not found", "ATTACHMENT_NOT_FOUND");
  const attachment = await FinancialAttachment.findOne({ _id: attachmentId, expenseId, businessId }).select("+data"); if (!attachment) throw new ApiError(404, "Attachment not found", "ATTACHMENT_NOT_FOUND");
  res.setHeader("Content-Type", attachment.mimeType); res.setHeader("Content-Length", attachment.size); res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(attachment.fileName)}`); res.setHeader("Cache-Control", "private, no-store"); res.send(attachment.data);
};
export const createExpense: RequestHandler = async (req, res) => {
  const { businessId, actorId } = scope(req); const settings = await setup(businessId, actorId);
  const parsed = z.object({ title: z.string().trim().min(2).max(180), description: z.string().trim().max(2000).optional(), categoryId: objectId, subcategory: z.string().trim().max(100).optional(), amount: z.number().finite().positive().max(1_000_000_000), taxAmount: z.number().finite().min(0).max(1_000_000_000).default(0), currency, expenseDate: z.coerce.date(), dueDate: z.coerce.date().optional(), payee: z.string().trim().max(180).optional(), notes: z.string().trim().max(2000).optional(), tags: z.array(z.string().trim().min(1).max(40)).max(30).default([]), responsibleUserId: objectId.optional() }).safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid expense", "INVALID_EXPENSE");
  if (parsed.data.currency !== settings?.baseCurrency) throw new ApiError(422, "Foreign-currency expenses are deferred until multi-currency posting is enabled", "MULTICURRENCY_NOT_ENABLED");
  if (!await FinancialCategory.exists({ _id: parsed.data.categoryId, businessId, kind: "expense", status: "active" })) throw new ApiError(400, "Expense category is invalid", "INVALID_EXPENSE_CATEGORY");
  if (parsed.data.dueDate && parsed.data.dueDate < parsed.data.expenseDate) throw new ApiError(400, "Due date must be on or after the expense date", "INVALID_DUE_DATE");
  if (parsed.data.responsibleUserId && !await User.exists({ _id: parsed.data.responsibleUserId, businessId, status: "active", role: { $in: [UserRole.BUSINESS_ADMIN, UserRole.STAFF] } })) throw new ApiError(400, "Responsible user must be an active member of this business", "INVALID_RESPONSIBLE_USER");
  const key = req.header("Idempotency-Key")?.trim(); if (!key || key.length < 8 || key.length > 200) throw new ApiError(400, "Idempotency-Key is required", "IDEMPOTENCY_KEY_REQUIRED"); const idempotencyHash = hashIdempotency(businessId, key); const requestHash = createHash("sha256").update(JSON.stringify({ ...parsed.data, expenseDate: parsed.data.expenseDate.toISOString(), dueDate: parsed.data.dueDate?.toISOString() ?? "" })).digest("hex");
  const prior = await Expense.findOne({ businessId, idempotencyHash }).select("+idempotencyHash +requestHash"); if (prior) { if (prior.requestHash !== requestHash) throw new ApiError(409, "Idempotency-Key was already used for another expense", "IDEMPOTENCY_KEY_REUSED"); res.json({ expense: prior, duplicate: true }); return; }
  try { const expense = await Expense.create({ ...parsed.data, businessId, reference: reference("EXP"), createdBy: actorId, status: "draft", attachments: [], idempotencyHash, requestHash }); res.status(201).json({ expense }); } catch (error) { if ((error as { code?: number }).code === 11000) { const duplicate = await Expense.findOne({ businessId, idempotencyHash }).select("+idempotencyHash +requestHash"); if (duplicate?.requestHash === requestHash) { res.json({ expense: duplicate, duplicate: true }); return; } throw new ApiError(409, "Expense request conflicts with an existing record", "DUPLICATE_EXPENSE"); } throw error; }
};
export const updateExpense: RequestHandler = async (req, res) => {
  const { businessId, actorId } = scope(req); const id = routeId(req.params.id); if (!mongoose.isValidObjectId(id)) throw new ApiError(404, "Expense not found", "EXPENSE_NOT_FOUND"); const expense = await Expense.findOne({ _id: id, businessId, createdBy: actorId, status: "draft" }); if (!expense) throw new ApiError(404, "Editable draft expense not found", "EXPENSE_NOT_EDITABLE");
  const parsed = z.object({ title: z.string().trim().min(2).max(180).optional(), description: z.string().trim().max(2000).optional(), categoryId: objectId.optional(), subcategory: z.string().trim().max(100).optional(), amount: z.number().finite().positive().max(1_000_000_000).optional(), taxAmount: z.number().finite().min(0).max(1_000_000_000).optional(), expenseDate: z.coerce.date().optional(), dueDate: z.coerce.date().optional(), payee: z.string().trim().max(180).optional(), notes: z.string().trim().max(2000).optional(), tags: z.array(z.string().trim().min(1).max(40)).max(30).optional() }).safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, "Invalid expense update", "INVALID_EXPENSE"); if (parsed.data.categoryId && !await FinancialCategory.exists({ _id: parsed.data.categoryId, businessId, kind: "expense", status: "active" })) throw new ApiError(400, "Expense category is invalid", "INVALID_EXPENSE_CATEGORY"); const finalExpenseDate=parsed.data.expenseDate??expense.expenseDate;const finalDueDate=parsed.data.dueDate??expense.dueDate;if(finalDueDate&&finalDueDate<finalExpenseDate)throw new ApiError(400,"Due date must be on or after the expense date","INVALID_DUE_DATE");
  Object.assign(expense, parsed.data); await expense.save(); res.json({ expense });
};
export const submitExpense: RequestHandler = async (req, res) => { const { businessId, actorId } = scope(req); const id = routeId(req.params.id); const expense = await Expense.findOneAndUpdate({ _id: id, businessId, createdBy: actorId, status: "draft" }, { $set: { status: "pending_approval" } }, { new: true }); if (expense) { res.json({ expense }); return; } const alreadySubmitted = await Expense.findOne({ _id: id, businessId, createdBy: actorId, status: { $in: ["pending_approval", "approved"] } }); if (alreadySubmitted) { res.json({ expense: alreadySubmitted, duplicate: true }); return; } throw new ApiError(409, "Only your draft expenses can be submitted", "EXPENSE_NOT_SUBMITTABLE"); };
export const decideExpense: RequestHandler = async (req, res) => {
  const { businessId, actorId, isAdmin } = scope(req); requireAdmin(isAdmin); const id = routeId(req.params.id); if (!mongoose.isValidObjectId(id)) throw new ApiError(404, "Expense not found", "EXPENSE_NOT_FOUND"); const parsed = z.object({ decision: z.enum(["approve", "reject"]), note: z.string().trim().max(1000).optional() }).safeParse(req.body); if (!parsed.success) throw new ApiError(400, "Invalid approval decision", "INVALID_APPROVAL");
  const expense = await Expense.findOne({ _id: id, businessId, status: "pending_approval" }); if (!expense) throw new ApiError(409, "Expense is not awaiting approval", "EXPENSE_NOT_PENDING");
  if (parsed.data.decision === "reject") { expense.status = "rejected"; expense.approvalNote = parsed.data.note; expense.approvedBy = new mongoose.Types.ObjectId(actorId); expense.approvedAt = new Date(); await expense.save(); res.json({ expense }); return; }
  const settings = await FinancialSettings.findOne({ businessId }); if (!settings) throw new ApiError(500, "Finance settings are unavailable", "FINANCE_NOT_READY");
  if (settings.accountingBasis === "accrual") {
    const expenseLedger = await accountOfType(businessId, "expense", "6000"), payable = await accountOfType(businessId, "liability", "2000");
    const amount = expense.amount + expense.taxAmount;
    const journal = await JournalEntry.findOne({ businessId, sourceModule: "expense", sourceRecord: String(expense._id), status: "posted" }) ?? await createPostedJournal({ businessId, actorId, reference: reference("JRN"), date: expense.expenseDate, description: `Expense ${expense.reference}: ${expense.title}`, sourceModule: "expense", sourceRecord: String(expense._id), currency: expense.currency, lines: [{ accountId: expenseLedger, debit: amount, credit: 0 }, { accountId: payable, debit: 0, credit: amount }] });
    await FinancialSettings.updateOne({ businessId }, { $set: { hasPostedHistory: true } });
    expense.approvalNote = parsed.data.note;
  }
  expense.status = "approved"; expense.approvedBy = new mongoose.Types.ObjectId(actorId); expense.approvedAt = new Date(); await expense.save(); res.json({ expense });
};
export const deleteExpense: RequestHandler = async (req, res) => {
  const { businessId, actorId } = scope(req); const id=routeId(req.params.id); const expense=await Expense.findOne({_id:id,businessId,createdBy:actorId,status:{$in:["draft","rejected"]}});if(!expense)throw new ApiError(409,"Only your draft or rejected expense can be deleted","EXPENSE_NOT_DELETABLE");
  const attachmentIds=expense.attachments.map((item)=>item.storageKey).filter((value)=>mongoose.isValidObjectId(value));if(attachmentIds.length)await FinancialAttachment.deleteMany({_id:{$in:attachmentIds},businessId,expenseId:expense._id});await expense.deleteOne();res.status(204).end();
};
export const payExpense: RequestHandler = async (req, res) => {
  const { businessId, actorId, isAdmin } = scope(req); requireAdmin(isAdmin); const expenseId = routeId(req.params.id); if (!mongoose.isValidObjectId(expenseId)) throw new ApiError(404, "Expense not found", "EXPENSE_NOT_FOUND");
  const parsed = z.object({ amount: z.number().finite().positive().max(1_000_000_000), accountId: objectId, method: z.enum(["bank_transfer", "cash", "card", "mobile_money", "online", "other"]), reference: z.string().trim().max(200).optional(), paidAt: z.coerce.date().optional() }).safeParse(req.body); if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid expense payment", "INVALID_EXPENSE_PAYMENT");
  const key = req.header("Idempotency-Key")?.trim(); if (!key || key.length < 8 || key.length > 200) throw new ApiError(400, "Idempotency-Key is required", "IDEMPOTENCY_KEY_REQUIRED"); const idempotencyHash = hashIdempotency(businessId, key); const paidAt = parsed.data.paidAt ?? new Date(); const requestHash = createHash("sha256").update(JSON.stringify({ expenseId, amount: parsed.data.amount, accountId: parsed.data.accountId, method: parsed.data.method, reference: parsed.data.reference ?? "", paidAt: parsed.data.paidAt?.toISOString() ?? "" })).digest("hex"); const previous = await ExpensePayment.findOne({ businessId, idempotencyHash }).select("+idempotencyHash +requestHash");
  if (previous) {
    if(previous.status!=="posted")throw new ApiError(409,"This expense payment was reversed and cannot be replayed","PAYMENT_ALREADY_REVERSED");
    if (previous.requestHash !== requestHash) throw new ApiError(409, "Idempotency-Key was already used for another expense payment", "IDEMPOTENCY_KEY_REUSED");
    const [currentExpense, totalAgg] = await Promise.all([Expense.findOne({ _id: previous.expenseId, businessId }), ExpensePayment.aggregate([{ $match: { businessId: new mongoose.Types.ObjectId(businessId), status: "posted", expenseId: previous.expenseId } }, { $group: { _id: null, total: { $sum: "$amount" } } }])]);
    if (currentExpense) await Expense.updateOne({ _id: currentExpense._id, businessId }, { $max: { paidTotal: totalAgg[0]?.total ?? previous.amount } });
    let journal = await JournalEntry.findOne({ businessId, sourceModule: "expense_payment", sourceRecord: String(previous._id), status: "posted" });
    if (!journal) {
      const [expense, account, settings] = await Promise.all([Expense.findOne({ _id: previous.expenseId, businessId }), FinancialAccount.findOne({ _id: previous.financialAccountId, businessId }), FinancialSettings.findOne({ businessId })]);
      if (!expense || !account || !settings) throw new ApiError(503, "Payment posting needs administrator reconciliation", "PAYMENT_POSTING_PENDING");
      const contra = settings.accountingBasis === "accrual" ? await accountOfType(businessId, "liability", "2000") : await accountOfType(businessId, "expense", "6000");
      journal = await createPostedJournal({ businessId, actorId, reference: reference("JRN"), date: previous.paidAt, description: `Payment for ${expense.reference}: ${expense.title}`, sourceModule: "expense_payment", sourceRecord: String(previous._id), currency: previous.currency, lines: [{ accountId: contra, debit: previous.amount, credit: 0 }, { accountId: String(account.chartAccountId), financialAccountId: String(account._id), debit: 0, credit: previous.amount }] });
    }
    res.json({ payment: previous, journal, duplicate: true }); return;
  }
  const expense = await Expense.findOne({ _id: expenseId, businessId, status: "approved" }); if (!expense) throw new ApiError(409, "Only an approved expense can be paid", "EXPENSE_NOT_PAYABLE");
  const account = await FinancialAccount.findOne({ _id: parsed.data.accountId, businessId, status: "active", currency: expense.currency }); if (!account) throw new ApiError(400, "Payment account is invalid or uses another currency", "INVALID_FINANCIAL_ACCOUNT");
  const settings = await FinancialSettings.findOne({ businessId }); const outstanding = Math.max(0, expense.amount + expense.taxAmount - expense.paidTotal); if (parsed.data.amount > outstanding + 0.001) throw new ApiError(400, "Payment exceeds this expense's outstanding balance", "PAYMENT_EXCEEDS_BALANCE");
  let payment; try { payment = await ExpensePayment.create({ businessId, expenseId: expense._id, financialAccountId: account._id, amount: parsed.data.amount, currency: expense.currency, method: parsed.data.method, reference: parsed.data.reference, paidAt, idempotencyHash, requestHash, recordedBy: actorId }); } catch (error) { if ((error as { code?: number }).code === 11000) throw new ApiError(409, "This payment request was already recorded; reload the expense", "DUPLICATE_EXPENSE_PAYMENT"); throw error; }
  const reserved = await Expense.findOneAndUpdate({ _id: expense._id, businessId, status: "approved", $expr: { $lte: [{ $add: [{ $ifNull: ["$paidTotal", 0] }, parsed.data.amount] }, { $add: ["$amount", "$taxAmount"] }] } }, { $inc: { paidTotal: parsed.data.amount } }, { new: true });
  if (!reserved) { await ExpensePayment.deleteOne({ _id: payment._id }); throw new ApiError(409, "Expense balance changed. Reload it and retry the payment.", "EXPENSE_BALANCE_CHANGED"); }
  const cashAccountId = String(account.chartAccountId); const expenseLedger = await accountOfType(businessId, "expense", "6000"); const payable = await accountOfType(businessId, "liability", "2000"); const accrual = settings?.accountingBasis === "accrual";
  try {
    const journal = await createPostedJournal({ businessId, actorId, reference: reference("JRN"), date: payment.paidAt, description: `Payment for ${expense.reference}: ${expense.title}`, sourceModule: "expense_payment", sourceRecord: String(payment._id), currency: expense.currency, lines: [{ accountId: accrual ? payable : expenseLedger, debit: payment.amount, credit: 0 }, { accountId: cashAccountId, financialAccountId: String(account._id), debit: 0, credit: payment.amount }] });
    await FinancialSettings.updateOne({ businessId }, { $set: { hasPostedHistory: true } }); res.status(201).json({ payment, journal, outstandingAmount: outstanding - payment.amount });
  } catch (error) { throw error; }
};

export const listIncome: RequestHandler = async (req, res) => { const { businessId, actorId, isAdmin } = scope(req); requireAdmin(isAdmin); await setup(businessId, actorId); const items = await IncomeRecord.find({ businessId }).populate("categoryId", "name").sort({ incomeDate: -1 }).limit(Math.min(100, Math.max(1, Number(req.query.limit) || 50))).lean(); res.json({ items }); };
export const createIncome: RequestHandler = async (req, res) => {
  const { businessId, actorId, isAdmin } = scope(req); requireAdmin(isAdmin); const settings = await setup(businessId, actorId);
  const parsed = z.object({ title: z.string().trim().min(2).max(180), description: z.string().trim().max(2000).optional(), categoryId: objectId, amount: z.number().finite().positive().max(1_000_000_000), currency, incomeDate: z.coerce.date(), customerName: z.string().trim().max(180).optional(), accountId: objectId.optional() }).safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid income", "INVALID_INCOME");
  if (parsed.data.currency !== settings?.baseCurrency) throw new ApiError(422, "Foreign-currency income is deferred until multi-currency posting is enabled", "MULTICURRENCY_NOT_ENABLED");
  if (!await FinancialCategory.exists({ _id: parsed.data.categoryId, businessId, kind: "income", status: "active" })) throw new ApiError(400, "Income category is invalid", "INVALID_INCOME_CATEGORY");
  if (parsed.data.accountId && !await FinancialAccount.exists({ _id: parsed.data.accountId, businessId, status: "active", currency: parsed.data.currency })) throw new ApiError(400, "Financial account is invalid or has a different currency", "INVALID_FINANCIAL_ACCOUNT");
  const key=req.header("Idempotency-Key")?.trim();if(!key||key.length<8||key.length>200)throw new ApiError(400,"Idempotency-Key is required","IDEMPOTENCY_KEY_REQUIRED");const idempotencyHash=hashIdempotency(businessId,key);const requestHash=createHash("sha256").update(JSON.stringify({...parsed.data,incomeDate:parsed.data.incomeDate.toISOString()})).digest("hex");const prior=await IncomeRecord.findOne({businessId,idempotencyHash}).select("+idempotencyHash +requestHash");if(prior){if(prior.requestHash!==requestHash)throw new ApiError(409,"Idempotency-Key was already used for another income record","IDEMPOTENCY_KEY_REUSED");res.json({income:prior,duplicate:true});return;}
  try{const record=await IncomeRecord.create({...parsed.data,businessId,reference:reference("INC"),createdBy:actorId,status:"draft",idempotencyHash,requestHash});res.status(201).json({income:record});}catch(error){if((error as{code?:number}).code===11000){const duplicate=await IncomeRecord.findOne({businessId,idempotencyHash}).select("+idempotencyHash +requestHash");if(duplicate?.requestHash===requestHash){res.json({income:duplicate,duplicate:true});return;}throw new ApiError(409,"Income request conflicts with an existing record","DUPLICATE_INCOME");}throw error;}
};
export const recognizeIncome: RequestHandler = async (req, res) => {
  const { businessId, actorId, isAdmin } = scope(req); requireAdmin(isAdmin); const id = routeId(req.params.id); if (!mongoose.isValidObjectId(id)) throw new ApiError(404, "Income record not found", "INCOME_NOT_FOUND");
  const income = await IncomeRecord.findOne({ _id: id, businessId }); if (!income) throw new ApiError(404, "Income record not found", "INCOME_NOT_FOUND"); if (income.status === "recognized") { const priorJournal=await JournalEntry.findOne({businessId,sourceModule:"income",sourceRecord:String(income._id),status:"posted"});if(priorJournal){res.json({income,journal:priorJournal,duplicate:true});return;}throw new ApiError(503,"Recognized income journal needs administrator reconciliation","INCOME_POSTING_PENDING");}if(income.status!=="draft")throw new ApiError(409,"Reversed income cannot be recognized again","INCOME_NOT_RECOGNIZABLE"); const settings = await FinancialSettings.findOne({ businessId }); if (!settings) throw new ApiError(500, "Finance settings are unavailable", "FINANCE_NOT_READY");
  const revenue = await accountOfType(businessId, "revenue", "4000"); let lines: Array<{ accountId: string; financialAccountId?: string; debit: number; credit: number }>;
  if (settings.accountingBasis === "cash") {
    if (!income.accountId) throw new ApiError(400, "Cash-basis income must be linked to the account that received it", "INCOME_ACCOUNT_REQUIRED");
    const account = await FinancialAccount.findOne({ _id: income.accountId, businessId, currency: income.currency, status: "active" }); if (!account) throw new ApiError(400, "Income account is invalid", "INVALID_FINANCIAL_ACCOUNT");
    lines = [{ accountId: String(account.chartAccountId), financialAccountId: String(account._id), debit: income.amount, credit: 0 }, { accountId: revenue, debit: 0, credit: income.amount }];
  } else { const receivable = await accountOfType(businessId, "asset", "1100"); lines = [{ accountId: receivable, debit: income.amount, credit: 0 }, { accountId: revenue, debit: 0, credit: income.amount }]; }
  const journal = await JournalEntry.findOne({ businessId, sourceModule: "income", sourceRecord: String(income._id), status: "posted" }) ?? await createPostedJournal({ businessId, actorId, reference: reference("JRN"), date: income.incomeDate, description: `Income ${income.reference}: ${income.title}`, sourceModule: "income", sourceRecord: String(income._id), currency: income.currency, lines });
  income.status = "recognized"; income.recognizedBy = new mongoose.Types.ObjectId(actorId); income.recognizedAt = new Date(); await income.save(); await FinancialSettings.updateOne({ businessId }, { $set: { hasPostedHistory: true } }); res.json({ income, journal });
};

export const listFinancialTransactions: RequestHandler = async (req, res) => {
  const { businessId, actorId, isAdmin } = scope(req); requireAdmin(isAdmin); await setup(businessId, actorId); const page = Math.max(1, Number(req.query.page) || 1), limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50)); const filter: Record<string, unknown> = { businessId, status: "posted" }; if (typeof req.query.from === "string" && !Number.isNaN(Date.parse(req.query.from))) filter.transactionDate = { $gte: new Date(req.query.from) }; if (typeof req.query.to === "string" && !Number.isNaN(Date.parse(req.query.to))) (filter.transactionDate as Record<string, Date>).$lte = new Date(req.query.to); if (typeof req.query.sourceModule === "string") filter.sourceModule = req.query.sourceModule;
  const [items, total] = await Promise.all([JournalEntry.find(filter).sort({ transactionDate: -1, createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate("createdBy", "name").lean(), JournalEntry.countDocuments(filter)]); res.json({ items, page, limit, total, pages: Math.ceil(total / limit) });
};
export const postManualJournal: RequestHandler = async (req, res) => {
  const { businessId, actorId, isAdmin } = scope(req); requireAdmin(isAdmin); const settings = await setup(businessId, actorId);
  const parsed = z.object({ date: z.coerce.date(), description: z.string().trim().min(3).max(500), currency, lines: z.array(z.object({ accountId: objectId, debit: z.number().finite().min(0), credit: z.number().finite().min(0), memo: z.string().trim().max(300).optional() })).min(2).max(100) }).safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid journal entry", "INVALID_JOURNAL_ENTRY");
  if (parsed.data.currency !== settings?.baseCurrency) throw new ApiError(422, "Journal currency must match the configured base currency", "MULTICURRENCY_NOT_ENABLED");
  const key=req.header("Idempotency-Key")?.trim();if(!key||key.length<8||key.length>200)throw new ApiError(400,"Idempotency-Key is required","IDEMPOTENCY_KEY_REQUIRED");const sourceRecord=hashIdempotency(businessId,key);const requestHash=createHash("sha256").update(JSON.stringify({...parsed.data,date:parsed.data.date.toISOString()})).digest("hex");
  const prior=await JournalEntry.findOne({businessId,sourceModule:"manual",sourceRecord});if(prior){const priorHash=createHash("sha256").update(JSON.stringify({date:prior.transactionDate.toISOString(),description:prior.description,currency:prior.currency,lines:prior.lines.map(line=>({accountId:String(line.accountId),debit:line.debit,credit:line.credit,memo:line.memo}))})).digest("hex");if(priorHash!==requestHash)throw new ApiError(409,"Idempotency-Key was already used for a different journal entry","IDEMPOTENCY_KEY_REUSED");res.json({journal:prior,duplicate:true});return;}
  const journal = await createPostedJournal({ businessId, actorId, reference: reference("JRN"), date: parsed.data.date, description: parsed.data.description, sourceModule: "manual", sourceRecord, currency: parsed.data.currency, lines: parsed.data.lines });
  await FinancialSettings.updateOne({ businessId }, { $set: { hasPostedHistory: true } }); res.status(201).json({ journal });
};
export const reverseJournal: RequestHandler = async (req, res) => {
  const { businessId, actorId, isAdmin } = scope(req); requireAdmin(isAdmin); const id = routeId(req.params.id); if (!mongoose.isValidObjectId(id)) throw new ApiError(404, "Journal entry not found", "JOURNAL_NOT_FOUND"); const parsed = z.object({ reason: z.string().trim().min(3).max(500) }).safeParse(req.body); if (!parsed.success) throw new ApiError(400, "A reversal reason is required", "INVALID_REVERSAL");
  const original = await JournalEntry.findOne({ _id: id, businessId, status: "posted" }); if (!original) throw new ApiError(404, "Journal entry not found", "JOURNAL_NOT_FOUND");
  if (original.sourceModule === "expense") { const expense = await Expense.findOne({ _id: original.sourceRecord, businessId }); if (expense?.paidTotal) throw new ApiError(409, "Reverse expense payments before reversing the approved expense", "EXPENSE_HAS_PAYMENTS"); }
  const journal = await postReversal({ businessId, actorId, entryId: id, reason: parsed.data.reason });
  if (original.sourceModule === "income") await IncomeRecord.updateOne({ _id: original.sourceRecord, businessId }, { $set: { status: "reversed" } });
  if (original.sourceModule === "expense") await Expense.updateOne({ _id: original.sourceRecord, businessId }, { $set: { status: "cancelled" } });
  if (original.sourceModule === "expense_payment") {
    const payment = await ExpensePayment.findOneAndUpdate({ _id: original.sourceRecord, businessId, status: "posted" }, { $set: { status: "reversed", reversedAt: new Date(), reversedBy: actorId, reversalReason: parsed.data.reason } }, { new: true });
    if (payment) { const sum = await ExpensePayment.aggregate([{ $match: { expenseId: payment.expenseId, businessId: new mongoose.Types.ObjectId(businessId), status: "posted" } }, { $group: { _id: null, total: { $sum: "$amount" } } }]); await Expense.updateOne({ _id: payment.expenseId, businessId }, { $set: { paidTotal: sum[0]?.total ?? 0 } }); }
  }
  res.status(original.reversedBy ? 200 : 201).json({ journal, duplicate: Boolean(original.reversedBy) });
};

export const getFinancialOverview: RequestHandler = async (req, res) => {
  const { businessId, actorId, isAdmin } = scope(req); requireAdmin(isAdmin); const settings = await setup(businessId, actorId); const business = new mongoose.Types.ObjectId(businessId);
  const [accountRollups, monthly, cashBalance, cashTotals, recentTransactions] = await Promise.all([
    JournalEntry.aggregate([{ $match: { businessId: business, status: "posted" } }, { $unwind: "$lines" }, { $lookup: { from: "chartofaccounts", localField: "lines.accountId", foreignField: "_id", as: "account" } }, { $unwind: "$account" }, { $group: { _id: { type: "$account.type", code: "$account.code" }, debit: { $sum: "$lines.debit" }, credit: { $sum: "$lines.credit" } } }]),
    JournalEntry.aggregate([{ $match: { businessId: business, status: "posted" } }, { $unwind: "$lines" }, { $lookup: { from: "chartofaccounts", localField: "lines.accountId", foreignField: "_id", as: "account" } }, { $unwind: "$account" }, { $group: { _id: { year: { $year: "$transactionDate" }, month: { $month: "$transactionDate" } }, revenue: { $sum: { $cond: [{ $in: ["$account.type", ["revenue", "other_income"]] }, { $subtract: ["$lines.credit", "$lines.debit"] }, 0] } }, expenses: { $sum: { $cond: [{ $in: ["$account.type", ["expense", "other_expense", "cost_of_goods_sold"]] }, { $subtract: ["$lines.debit", "$lines.credit"] }, 0] } }, inflow: { $sum: { $cond: [{ $and: [{ $not: [{ $in: ["$sourceModule", ["account_transfer", "account_opening"]] }] }, { $ne: [{ $ifNull: ["$lines.financialAccountId", null] }, null] }, { $gt: [{ $subtract: ["$lines.debit", "$lines.credit"] }, 0] }] }, { $subtract: ["$lines.debit", "$lines.credit"] }, 0] } }, outflow: { $sum: { $cond: [{ $and: [{ $not: [{ $in: ["$sourceModule", ["account_transfer", "account_opening"]] }] }, { $ne: [{ $ifNull: ["$lines.financialAccountId", null] }, null] }, { $lt: [{ $subtract: ["$lines.debit", "$lines.credit"] }, 0] }] }, { $subtract: ["$lines.credit", "$lines.debit"] }, 0] } } } }, { $sort: { "_id.year": 1, "_id.month": 1 } }, { $limit: 12 }]),
    JournalEntry.aggregate([{ $match: { businessId: business, status: "posted", "lines.financialAccountId": { $exists: true } } }, { $unwind: "$lines" }, { $match: { "lines.financialAccountId": { $exists: true } } }, { $group: { _id: null, balance: { $sum: { $subtract: ["$lines.debit", "$lines.credit"] } } } }]),
    JournalEntry.aggregate([{ $match: { businessId: business, status: "posted", sourceModule: { $nin: ["account_transfer", "account_opening"] }, "lines.financialAccountId": { $exists: true } } }, { $unwind: "$lines" }, { $match: { "lines.financialAccountId": { $exists: true } } }, { $group: { _id: null, inflow: { $sum: { $cond: [{ $gt: [{ $subtract: ["$lines.debit", "$lines.credit"] }, 0] }, { $subtract: ["$lines.debit", "$lines.credit"] }, 0] } }, outflow: { $sum: { $cond: [{ $lt: [{ $subtract: ["$lines.debit", "$lines.credit"] }, 0] }, { $subtract: ["$lines.credit", "$lines.debit"] }, 0] } } } }]),
    JournalEntry.find({ businessId, status: "posted" }).sort({ transactionDate: -1, createdAt: -1 }).limit(8).select("reference transactionDate description sourceModule currency lines.debit").lean(),
  ]);
  let revenue=0,expenses=0,receivables=0,payables=0;for(const row of accountRollups){const amount=row.credit-row.debit;if(["revenue","other_income"].includes(row._id.type))revenue+=amount;if(["expense","other_expense","cost_of_goods_sold"].includes(row._id.type))expenses-=amount;if(row._id.code==="1100")receivables-=amount;if(row._id.code==="2000")payables+=amount;}
  const cashInflow=cashTotals[0]?.inflow??0,cashOutflow=cashTotals[0]?.outflow??0,availableCash=cashBalance[0]?.balance??0;
  const recent=recentTransactions.map((entry)=>({ _id:entry._id, date:entry.transactionDate, reference:entry.reference, description:entry.description, sourceModule:entry.sourceModule, amount:entry.lines.reduce((sum,line)=>sum+line.debit,0), currency:entry.currency }));
  res.json({ currency:settings?.baseCurrency??"NGN", summary: { revenue, expenses, profit: revenue - expenses, cashInflow, cashOutflow, netCashFlow: cashInflow - cashOutflow, availableCash, accountsReceivable: receivables, accountsPayable: payables }, monthly: monthly.map((row)=>({ month:`${row._id.year}-${String(row._id.month).padStart(2,"0")}`,revenue:row.revenue,expenses:row.expenses,inflow:row.inflow,outflow:row.outflow })), recentTransactions:recent });
};
