import mongoose, { type ClientSession, type HydratedDocument } from "mongoose";
import { createHash } from "node:crypto";
import { ChartOfAccount } from "../models/ChartOfAccount.js";
import { FinancialCategory } from "../models/FinancialCategory.js";
import { FinancialSettings } from "../models/FinancialSettings.js";
import { JournalEntry, type JournalEntryRecord } from "../models/JournalEntry.js";
import { FinancialAccount } from "../models/FinancialAccount.js";
import { ApiError } from "../utils/ApiError.js";

const DEFAULT_ACCOUNTS = [
  ["1000", "Cash and Bank", "asset"], ["1100", "Accounts Receivable", "asset"], ["1200", "Inventory", "asset"],
  ["2000", "Accounts Payable", "liability"], ["3000", "Opening Balance Equity", "equity"], ["3100", "Retained Earnings", "equity"],
  ["4000", "Sales Revenue", "revenue"], ["4100", "Service Revenue", "revenue"], ["5000", "Cost of Goods Sold", "cost_of_goods_sold"], ["6000", "Operating Expenses", "expense"], ["6100", "Taxes and Fees", "expense"], ["7000", "Other Income", "other_income"], ["7100", "Other Expenses", "other_expense"],
] as const;
const DEFAULT_CATEGORIES = [
  ["Rent", "expense"], ["Utilities", "expense"], ["Office Supplies", "expense"], ["Salaries and Wages", "expense"], ["Professional Fees", "expense"], ["Marketing", "expense"], ["Transport and Delivery", "expense"], ["Software and Technology", "expense"], ["Bank Charges", "expense"], ["Inventory and Operations", "expense"], ["Taxes and Compliance", "expense"], ["Other Expense", "expense"],
  ["Product Sales", "income"], ["Service Revenue", "income"], ["Consulting Fees", "income"], ["Rental Income", "income"], ["Interest Income", "income"], ["Other Income", "income"],
] as const;

export async function ensureFinanceFoundation(businessId: string, userId: string) {
  const existingSettings = await FinancialSettings.findOne({ businessId }).lean();
  if (existingSettings) return existingSettings;
  const business = new mongoose.Types.ObjectId(businessId);
  const actor = new mongoose.Types.ObjectId(userId);
  try {
    await Promise.all(DEFAULT_ACCOUNTS.map(([code, name, type]) => ChartOfAccount.updateOne({ businessId: business, code }, { $setOnInsert: { businessId: business, code, name, type, isSystem: true, status: "active", createdBy: actor } }, { upsert: true })));
    await Promise.all(DEFAULT_CATEGORIES.map(([name, kind]) => FinancialCategory.updateOne({ businessId: business, name, kind }, { $setOnInsert: { businessId: business, name, kind, isSystem: true, status: "active", createdBy: actor } }, { upsert: true })));
    await FinancialSettings.updateOne({ businessId: business }, { $setOnInsert: { businessId: business, accountingBasis: "accrual", baseCurrency: "NGN", hasPostedHistory: false } }, { upsert: true });
  } catch (error) { if ((error as { code?: number }).code !== 11000) throw error; }
  return FinancialSettings.findOne({ businessId: business }).lean();
}

export function money(value: number) { return Math.round((value + Number.EPSILON) * 100) / 100; }
export function hashIdempotency(businessId: string, key: string) { return createHash("sha256").update(`${businessId}:${key}`).digest("hex"); }
export function validateJournalBalance(lines: Array<{ debit: number; credit: number }>) {
  if (lines.length < 2) throw new ApiError(400, "A journal entry needs at least two lines", "INVALID_JOURNAL_LINES");
  const debit = money(lines.reduce((sum, line) => sum + line.debit, 0));
  const credit = money(lines.reduce((sum, line) => sum + line.credit, 0));
  if (Math.abs(debit - credit) > 0.005 || debit <= 0) throw new ApiError(400, "Journal debits must equal credits", "UNBALANCED_JOURNAL");
  for (const line of lines) if (line.debit < 0 || line.credit < 0 || (line.debit > 0 && line.credit > 0) || (line.debit === 0 && line.credit === 0)) throw new ApiError(400, "Each journal line must contain either a debit or a credit", "INVALID_JOURNAL_LINE");
  return { debit, credit };
}

export async function createPostedJournal(input: {
  businessId: string; actorId: string; reference: string; date: Date; description: string; sourceModule: string; sourceRecord?: string; currency: string;
  lines: Array<{ accountId: string; financialAccountId?: string; debit: number; credit: number; memo?: string }>;
  session?: ClientSession;
}): Promise<HydratedDocument<JournalEntryRecord>> {
  if (input.lines.some((line) => line.financialAccountId) && !input.session) {
    const session = await mongoose.startSession();
    try {
      let entry: HydratedDocument<JournalEntryRecord> | undefined;
      await session.withTransaction(async () => { entry = await createPostedJournal({ ...input, session }); });
      if (!entry) throw new ApiError(500, "Journal transaction committed without an entry", "JOURNAL_POSTING_FAILED");
      return entry;
    } finally { await session.endSession(); }
  }
  const currency = input.currency.toUpperCase();
  validateJournalBalance(input.lines);
  if (input.lines.some((line) => !mongoose.isValidObjectId(line.accountId) || (line.financialAccountId && !mongoose.isValidObjectId(line.financialAccountId)))) throw new ApiError(400, "Invalid account reference", "INVALID_ACCOUNT");
  const chartIds = [...new Set(input.lines.map((line) => line.accountId))];
  const chartAccounts = await ChartOfAccount.find({ businessId: input.businessId, _id: { $in: chartIds }, status: "active" }).select("_id").session(input.session ?? null).lean();
  if (chartAccounts.length !== chartIds.length) throw new ApiError(400, "Journal lines must use active accounts from this business", "INVALID_ACCOUNT");
  const financialIds = [...new Set(input.lines.flatMap((line) => line.financialAccountId ? [line.financialAccountId] : []))];
  if (financialIds.length) {
    const financialAccounts = await FinancialAccount.find({ businessId: input.businessId, _id: { $in: financialIds }, status: "active", currency }).select("_id chartAccountId version").session(input.session ?? null).lean();
    if (financialAccounts.length !== financialIds.length) throw new ApiError(400, "Financial account currency or business does not match the journal", "INVALID_FINANCIAL_ACCOUNT");
    for (const line of input.lines) if (line.financialAccountId) {
      const linked = financialAccounts.find((account) => String(account._id) === line.financialAccountId);
      if (!linked || String(linked.chartAccountId) !== line.accountId) throw new ApiError(400, "Financial account does not match its linked ledger account", "ACCOUNT_LINK_MISMATCH");
    }
    if (input.session) for (const account of financialAccounts) {
      const versionFilter = account.version === undefined ? { $or: [{ version: { $exists: false } }, { version: 0 }] } : { version: account.version };
      const locked = await FinancialAccount.updateOne({ _id: account._id, businessId: input.businessId, ...versionFilter }, { $inc: { version: 1 } }, { session: input.session });
      if (locked.modifiedCount !== 1) throw new ApiError(409, "Financial account changed during posting. Retry with the same idempotency key.", "ACCOUNT_BALANCE_CHANGED");
    }
  }
  try {
    const doc = { businessId: input.businessId, reference: input.reference, transactionDate: input.date, description: input.description, sourceModule: input.sourceModule, sourceRecord: input.sourceRecord, currency, status: "posted" as const, lines: input.lines.map((line) => ({ ...line, currency })), createdBy: input.actorId, postedBy: input.actorId, postedAt: new Date() };
    const entry = input.session ? (await JournalEntry.create([doc], { session: input.session }))[0]! : await JournalEntry.create(doc);
    await FinancialSettings.updateOne({ businessId: input.businessId }, { $set: { hasPostedHistory: true } }, input.session ? { session: input.session } : undefined);
    return entry;
  } catch (error) {
    if ((error as { code?: number }).code === 11000) throw new ApiError(409, "This financial event has already been posted", "DUPLICATE_FINANCIAL_POSTING");
    throw error;
  }
}

export async function postReversal(input: { businessId: string; actorId: string; entryId: string; reason: string }) {
  const original = await JournalEntry.findOne({ _id: input.entryId, businessId: input.businessId, status: "posted" });
  if (!original) throw new ApiError(404, "Unreversed posted journal entry not found", "JOURNAL_NOT_FOUND");
  if (original.reversedBy) { const existing=await JournalEntry.findOne({ _id: original.reversedBy, businessId: input.businessId }); if(!existing)throw new ApiError(500,"Existing reversal journal is missing","REVERSAL_ENTRY_MISSING"); return existing; }
  let reversal=await JournalEntry.findOne({businessId:input.businessId,sourceModule:"reversal",sourceRecord:String(original._id),status:"posted"});
  if(!reversal){
    try { reversal = await createPostedJournal({ businessId: input.businessId, actorId: input.actorId, reference: `REV-${original.reference}`, date: new Date(), description: `Reversal of ${original.reference}: ${input.reason}`, sourceModule: "reversal", sourceRecord: String(original._id), currency: original.currency, lines: original.lines.map((line) => ({ accountId: String(line.accountId), ...(line.financialAccountId ? { financialAccountId: String(line.financialAccountId) } : {}), debit: line.credit, credit: line.debit, memo: `Reversal: ${line.memo ?? original.description}` })) }); }
    catch(error){if(!(error instanceof ApiError)||error.code!=="DUPLICATE_FINANCIAL_POSTING")throw error;reversal=await JournalEntry.findOne({businessId:input.businessId,sourceModule:"reversal",sourceRecord:String(original._id),status:"posted"});if(!reversal)throw error;}
  }
  if(!reversal)throw new ApiError(500,"Reversal journal could not be recovered","REVERSAL_ENTRY_MISSING");
  await JournalEntry.updateOne({ _id: original._id, businessId: input.businessId, status: "posted", $or: [{ reversedBy: { $exists: false } }, { reversedBy: reversal._id }] }, { $set: { reversedBy: reversal._id } });
  return reversal;
}
