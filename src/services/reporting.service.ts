import mongoose from "mongoose";
import { ChartOfAccount } from "../models/ChartOfAccount.js";
import { Expense } from "../models/Expense.js";
import { FinancialSettings } from "../models/FinancialSettings.js";
import { Invoice } from "../models/Invoice.js";
import { InvoicePayment } from "../models/InvoicePayment.js";
import { JournalEntry } from "../models/JournalEntry.js";
import { User, UserRole } from "../models/User.js";

export interface ReportPeriod { start: Date; endExclusive: Date }
const REPORT_TIME_ZONE = "Africa/Lagos";
function dateParts(date: Date, timezone = REPORT_TIME_ZONE) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  return { year: Number(parts.find((part) => part.type === "year")?.value), month: Number(parts.find((part) => part.type === "month")?.value), day: Number(parts.find((part) => part.type === "day")?.value) };
}
function localDateString(date: Date) { const p = dateParts(date); return `${p.year}-${String(p.month).padStart(2,"0")}-${String(p.day).padStart(2,"0")}`; }
function zonedMidnight(dateText: string) {
  const [year, month, day] = dateText.split("-").map(Number);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText)) throw new Error("Dates must use YYYY-MM-DD");
  const check = new Date(Date.UTC(year!, month! - 1, day!));
  if (check.toISOString().slice(0,10) !== dateText) throw new Error("Invalid calendar date");
  const target = Date.UTC(year!, month! - 1, day!); let guess = target;
  for (let index = 0; index < 3; index++) { const p = dateParts(new Date(guess)); const represented = Date.UTC(p.year, p.month - 1, p.day); const timeParts = new Intl.DateTimeFormat("en-GB", { timeZone: REPORT_TIME_ZONE, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date(guess)); const hour = Number(timeParts.find((part) => part.type === "hour")?.value ?? 0); const minute = Number(timeParts.find((part) => part.type === "minute")?.value ?? 0); const second = Number(timeParts.find((part) => part.type === "second")?.value ?? 0); guess = target - (represented + hour * 3600_000 + minute * 60_000 + second * 1000 - guess); }
  return new Date(guess);
}
function nextDate(dateText: string) { const [year, month, day] = dateText.split("-").map(Number); return new Date(Date.UTC(year!, month! - 1, day! + 1)).toISOString().slice(0,10); }
export function parseReportPeriod(from?: unknown, to?: unknown): ReportPeriod {
  const today = new Date(); const todayText = localDateString(today);
  const fromText = typeof from === "string" ? from : undefined;
  const toText = typeof to === "string" ? to : undefined;
  const monthStart = `${todayText.slice(0,7)}-01`;
  const start = zonedMidnight(fromText ? fromText.slice(0,10) : monthStart);
  const endExclusive = zonedMidnight(nextDate(toText ? toText.slice(0,10) : todayText));
  if (Number.isNaN(start.getTime()) || Number.isNaN(endExclusive.getTime()) || endExclusive <= start || endExclusive.getTime() - start.getTime() > 366 * 86400_000) throw new Error("Choose a valid date range of 366 days or less");
  return { start, endExclusive };
}
export function priorPeriod(period: ReportPeriod): ReportPeriod {
  const length = period.endExclusive.getTime() - period.start.getTime();
  return { start: new Date(period.start.getTime() - length), endExclusive: new Date(period.start) };
}
const businessObjectId = (id: string) => new mongoose.Types.ObjectId(id);

async function ledgerReport(businessId: string, period: ReportPeriod) {
  const business = businessObjectId(businessId);
  const [grouped, journals, settings] = await Promise.all([
    JournalEntry.aggregate([{ $match: { businessId: business, status: "posted", transactionDate: { $gte: period.start, $lt: period.endExclusive } } }, { $unwind: "$lines" }, { $group: { _id: { accountId: "$lines.accountId", currency: "$currency" }, debit: { $sum: "$lines.debit" }, credit: { $sum: "$lines.credit" } } }]),
    JournalEntry.find({ businessId, status: "posted", transactionDate: { $gte: period.start, $lt: period.endExclusive } }).select("reference transactionDate description sourceModule sourceRecord currency lines").sort({ transactionDate: -1 }).limit(500).lean(),
    FinancialSettings.findOne({ businessId }).lean(),
  ]);
  const accountIds = [...new Set(grouped.map((entry) => String(entry._id.accountId)))];
  const accounts = await ChartOfAccount.find({ businessId, _id: { $in: accountIds } }).select("code name type").lean();
  const byId = new Map(accounts.map((account) => [String(account._id), account]));
  const rows = grouped.map((entry) => {
    const account = byId.get(String(entry._id.accountId));
    const type = account?.type ?? "expense";
    const naturalAmount = ["revenue", "other_income"].includes(type) ? entry.credit - entry.debit : entry.debit - entry.credit;
    return { accountId: String(entry._id.accountId), accountCode: account?.code ?? "", accountName: account?.name ?? "Unknown account", accountType: type, currency: entry._id.currency, debit: round(entry.debit), credit: round(entry.credit), amount: round(naturalAmount) };
  });
  const currencies = [...new Set(rows.map((row) => row.currency))];
  const totalsByCurrency = currencies.map((currency) => {
    const currencyRows = rows.filter((row) => row.currency === currency);
    const total = (types: string[]) => round(currencyRows.filter((row) => types.includes(row.accountType)).reduce((sum, row) => sum + row.amount, 0));
    return { currency, revenue: total(["revenue"]), otherIncome: total(["other_income"]), costOfGoodsSold: total(["cost_of_goods_sold"]), operatingExpenses: total(["expense"]), otherExpenses: total(["other_expense"]) };
  });
  return { basis: settings?.accountingBasis ?? "accrual", totalsByCurrency, accountBreakdown: rows, journalEntries: journals.map((entry) => ({ id: String(entry._id), reference: entry.reference, date: entry.transactionDate, description: entry.description, source: entry.sourceModule, sourceRecord: entry.sourceRecord, currency: entry.currency, lines: entry.lines.map((line) => ({ accountId: String(line.accountId), debit: line.debit, credit: line.credit, memo: line.memo })) })), journalEntryCount: await JournalEntry.countDocuments({ businessId, status: "posted", transactionDate: { $gte: period.start, $lt: period.endExclusive } }) };
}
function round(value: number) { return Math.round((value + Number.EPSILON) * 100) / 100; }

export async function getProfitLossReport(businessId: string, period: ReportPeriod) {
  const ledger = await ledgerReport(businessId, period);
  return {
    reportType: "profit_and_loss", basis: ledger.basis, period: { from: period.start, toExclusive: period.endExclusive }, generatedAt: new Date(),
    reliability: { status: "incomplete", grossProfitAvailable: false, netProfitAvailable: false, reasons: ["Issued invoice revenue and payments are not yet posted to the finance ledger.", "Inventory costing is not connected to invoice sales, so cost of goods sold is incomplete."] },
    actualLedgerActivity: ledger.totalsByCurrency, grossProfit: null, netProfit: null,
    accountBreakdown: ledger.accountBreakdown, evidence: { journalEntryCount: ledger.journalEntryCount, journalEntries: ledger.journalEntries },
  };
}

export async function getRevenueReport(businessId: string, period: ReportPeriod) {
  const business = businessObjectId(businessId);
  const [ledger, invoices, payments] = await Promise.all([
    ledgerReport(businessId, period),
    Invoice.aggregate([{ $match: { businessId: business, documentKind: "invoice", documentStatus: "issued", issuedAt: { $gte: period.start, $lt: period.endExclusive } } }, { $group: { _id: "$currency", invoices: { $sum: 1 }, grossIssued: { $sum: "$total" }, discounts: { $sum: "$invoiceDiscountTotal" }, outstanding: { $sum: "$amountDue" } } }]),
    InvoicePayment.aggregate([{ $match: { businessId: business, status: "recorded", paidAt: { $gte: period.start, $lt: period.endExclusive } } }, { $group: { _id: "$currency", paymentCount: { $sum: 1 }, amountCollected: { $sum: "$amount" } } }]),
  ]);
  return { reportType: "revenue", period: { from: period.start, toExclusive: period.endExclusive }, generatedAt: new Date(), basis: ledger.basis, ledgerRevenue: ledger.totalsByCurrency.map((row) => ({ currency: row.currency, revenue: row.revenue, otherIncome: row.otherIncome })), issuedInvoices: invoices.map((row) => ({ currency: row._id, invoiceCount: row.invoices, grossIssued: round(row.grossIssued), discounts: round(row.discounts), outstanding: round(row.outstanding) })), customerPayments: payments.map((row) => ({ currency: row._id, count: row.paymentCount, collected: round(row.amountCollected) })), note: "Invoice issue value, customer cash collection and ledger revenue are separate measures. The current finance ledger does not yet include invoice postings.", evidence: { journalEntryCount: ledger.journalEntryCount, journalEntries: ledger.journalEntries } };
}

export async function getSalesReport(businessId: string, period: ReportPeriod) {
  const business = businessObjectId(businessId);
  const [rows, daily, topCustomers, invoices] = await Promise.all([
    Invoice.aggregate([{ $match: { businessId: business, documentKind: "invoice", documentStatus: "issued", issuedAt: { $gte: period.start, $lt: period.endExclusive } } }, { $group: { _id: "$currency", invoiceCount: { $sum: 1 }, grossSales: { $sum: "$subtotal" }, discounts: { $sum: "$invoiceDiscountTotal" }, tax: { $sum: "$taxTotal" }, invoicedTotal: { $sum: "$total" }, outstanding: { $sum: "$amountDue" } } }]),
    Invoice.aggregate([{ $match: { businessId: business, documentKind: "invoice", documentStatus: "issued", issuedAt: { $gte: period.start, $lt: period.endExclusive } } }, { $group: { _id: { date: { $dateToString: { format: "%Y-%m-%d", date: "$issuedAt", timezone: "UTC" } }, currency: "$currency" }, invoiceCount: { $sum: 1 }, total: { $sum: "$total" } } }, { $sort: { "_id.date": 1 } }]),
    Invoice.aggregate([{ $match: { businessId: business, documentKind: "invoice", documentStatus: "issued", issuedAt: { $gte: period.start, $lt: period.endExclusive }, customerId: { $exists: true } } }, { $group: { _id: { customerId: "$customerId", currency: "$currency" }, invoiceCount: { $sum: 1 }, total: { $sum: "$total" } } }, { $sort: { total: -1 } }, { $limit: 20 }, { $lookup: { from: "users", localField: "_id.customerId", foreignField: "_id", as: "customer" } }, { $unwind: { path: "$customer", preserveNullAndEmptyArrays: true } }, { $project: { customerId: "$_id.customerId", currency: "$_id.currency", customerName: "$customer.name", invoiceCount: 1, total: 1 } }]),
    Invoice.find({ businessId, documentKind: "invoice", documentStatus: "issued", issuedAt: { $gte: period.start, $lt: period.endExclusive } }).select("invoiceNumber title issuedAt currency total amountPaid amountDue customerSnapshot").sort({ issuedAt: -1 }).limit(500).lean(),
  ]);
  return { reportType: "sales", period: { from: period.start, toExclusive: period.endExclusive }, generatedAt: new Date(), totalsByCurrency: rows.map((r) => ({ currency: r._id, invoiceCount: r.invoiceCount, grossSales: round(r.grossSales), discounts: round(r.discounts), tax: round(r.tax), invoicedTotal: round(r.invoicedTotal), outstanding: round(r.outstanding) })), daily, topCustomers, invoices, note: "Sales are based on issued invoices. Drafts and quotations are excluded; payments are reported separately from sales." };
}

export async function getExpenseReport(businessId: string, period: ReportPeriod) {
  const business = businessObjectId(businessId);
  const [rows, entries, expenses] = await Promise.all([
    JournalEntry.aggregate([{ $match: { businessId: business, status: "posted", transactionDate: { $gte: period.start, $lt: period.endExclusive } } }, { $unwind: "$lines" }, { $lookup: { from: "chartofaccounts", localField: "lines.accountId", foreignField: "_id", as: "account" } }, { $unwind: "$account" }, { $match: { "account.type": { $in: ["expense", "other_expense", "cost_of_goods_sold"] } } }, { $group: { _id: { accountId: "$account._id", code: "$account.code", name: "$account.name", type: "$account.type", currency: "$currency" }, debit: { $sum: "$lines.debit" }, credit: { $sum: "$lines.credit" } } }]),
    JournalEntry.find({ businessId, status: "posted", transactionDate: { $gte: period.start, $lt: period.endExclusive } }).select("reference transactionDate description sourceModule sourceRecord currency lines").sort({ transactionDate: -1 }).limit(500).lean(),
    Expense.find({ businessId, status: "approved", expenseDate: { $gte: period.start, $lt: period.endExclusive } }).select("reference title categoryId amount taxAmount paidTotal currency expenseDate").populate("categoryId", "name").sort({ expenseDate: -1 }).limit(500).lean(),
  ]);
  const breakdown = rows.map((r) => ({ accountId: String(r._id.accountId), code: r._id.code, name: r._id.name, type: r._id.type, currency: r._id.currency, amount: round(r.debit - r.credit) }));
  return { reportType: "expenses", period: { from: period.start, toExclusive: period.endExclusive }, generatedAt: new Date(), postedLedgerBreakdown: breakdown, approvedExpenses: expenses, journalEntries: entries, note: "Posted ledger expenses drive accounting totals. Approved expense records are shown as their operational detail, not added again to ledger figures." };
}

export async function getDailyBusinessSummary(businessId: string, requestedDate?: unknown) {
  const yesterday = nextDate(localDateString(new Date(Date.now() - 86400_000)));
  const dateText = typeof requestedDate === "string" ? requestedDate : yesterday;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText) || Number.isNaN(zonedMidnight(dateText).getTime())) throw new Error("Summary date must use YYYY-MM-DD");
  const start = zonedMidnight(dateText); const period = { start, endExclusive: zonedMidnight(nextDate(dateText)) }; const business = businessObjectId(businessId);
  const [sales, payments, expenses, newCustomers, pendingApprovals, overdueInvoices, ledger] = await Promise.all([
    Invoice.aggregate([{ $match: { businessId: business, documentKind: "invoice", documentStatus: "issued", issuedAt: { $gte: period.start, $lt: period.endExclusive } } }, { $group: { _id: "$currency", count: { $sum: 1 }, total: { $sum: "$total" } } }]),
    InvoicePayment.aggregate([{ $match: { businessId: business, status: "recorded", paidAt: { $gte: period.start, $lt: period.endExclusive } } }, { $group: { _id: "$currency", count: { $sum: 1 }, total: { $sum: "$amount" } } }]),
    Expense.aggregate([{ $match: { businessId: business, status: "approved", expenseDate: { $gte: period.start, $lt: period.endExclusive } } }, { $group: { _id: "$currency", count: { $sum: 1 }, total: { $sum: { $add: ["$amount", "$taxAmount"] } } } }]),
    User.countDocuments().where("businessId").equals(business).where("role").equals(UserRole.CUSTOMER).where("createdAt").gte(period.start.getTime()).lt(period.endExclusive.getTime()),
    Expense.countDocuments({ businessId, status: "pending_approval" }),
    Invoice.countDocuments({ businessId, documentKind: "invoice", documentStatus: "issued", paymentStatus: { $ne: "paid" }, dueDate: { $lt: period.endExclusive } }),
    ledgerReport(businessId, period),
  ]);
  return { reportType: "daily_business_summary", date: dateText, timezone: REPORT_TIME_ZONE, period, generatedAt: new Date(), finalized: false, status: "provisional", sales, customerPayments: payments, approvedExpenses: expenses, newCustomers, attention: { expensesPendingApproval: pendingApprovals, overdueInvoices }, profit: { grossProfit: null, netProfit: null, status: "unavailable", reason: "Invoice revenue and inventory cost of goods sold are not fully connected to accounting." }, accountingActivity: ledger.totalsByCurrency, evidence: { journalEntryCount: ledger.journalEntryCount, journalEntries: ledger.journalEntries }, note: "Daily figures use Africa/Lagos business dates and are provisional; accounting period close is not implemented. Issued sales, cash collections and approved expenses are separate measures." };
}
