import mongoose from "mongoose";
import { Business } from "../../models/Business.js";
import { SYSTEM_MANAGED_BUSINESS_MODULES } from "../../config/business-module-registry.js";
import { Invoice } from "../../models/Invoice.js";
import { InventoryBalance } from "../../models/InventoryBalance.js";
import { Product } from "../../models/Product.js";
import { StoreOrder } from "../../models/StoreOrder.js";
import { User, UserRole } from "../../models/User.js";
import { WalletTransaction } from "../../models/WalletTransaction.js";
import { Wallet } from "../../models/Wallet.js";
import { getExpenseReport, getProfitLossReport, getRevenueReport, parseReportPeriod, priorPeriod, type ReportPeriod } from "../../services/reporting.service.js";
import type { BusinessIntelligenceSource } from "../../models/BusinessIntelligenceMessage.js";

export interface BusinessIntelligenceContext {
  business: { name: string; category?: string; currency: string; activeModules: string[]; createdAt: Date };
  period: { from: string; to: string; timezone: "Africa/Lagos" };
  data: Record<string, unknown>;
  sources: BusinessIntelligenceSource[];
  dataLimitations: string[];
}

function localDate(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  return `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}-${parts.find((part) => part.type === "day")?.value}`;
}

function monthDate(year: number, month: number, day: number): string {
  return new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
}

export function resolveBusinessQuestionPeriod(question: string, now = new Date()): ReportPeriod {
  const explicit = question.match(/\b(20\d{2}-\d{2}-\d{2})\s+(?:to|through|until)\s+(20\d{2}-\d{2}-\d{2})\b/i);
  if (explicit) return parseReportPeriod(explicit[1], explicit[2]);

  const today = localDate(now);
  const [year, month, day] = today.split("-").map(Number);
  const thisMonthStart = monthDate(year!, month!, 1);
  const todayPeriod = parseReportPeriod(today, today);
  const daysMatch = question.match(/\b(?:last|past|previous)\s+(\d{1,3})\s+days?\b/i);
  if (daysMatch) {
    const days = Number(daysMatch[1]);
    if (days > 0 && days <= 365) {
      const start = new Date(Date.UTC(year!, month! - 1, day! - (days - 1)));
      return parseReportPeriod(start.toISOString().slice(0, 10), today);
    }
  }
  if (/\byesterday\b/i.test(question)) {
    const date = new Date(Date.UTC(year!, month! - 1, day! - 1)).toISOString().slice(0, 10);
    return parseReportPeriod(date, date);
  }
  if (/\blast month\b|\bprevious month\b|\bmonth before\b/i.test(question)) {
    const start = month === 1 ? monthDate(year! - 1, 12, 1) : monthDate(year!, month! - 1, 1);
    const end = monthDate(year!, month!, 0);
    return parseReportPeriod(start, end);
  }
  if (/\bthis year\b|\byear to date\b/i.test(question)) {
    return parseReportPeriod(monthDate(year!, 1, 1), today);
  }
  if (/\bthis week\b|\bweek to date\b/i.test(question)) {
    const weekday = new Date(`${today}T12:00:00+01:00`).getUTCDay();
    const mondayOffset = weekday === 0 ? 6 : weekday - 1;
    const start = new Date(Date.UTC(year!, month! - 1, day! - mondayOffset)).toISOString().slice(0, 10);
    return parseReportPeriod(start, today);
  }
  if (/\bthis month\b|\bmonth to date\b/i.test(question)) return parseReportPeriod(thisMonthStart, today);
  return todayPeriod;
}

function periodLabel(period: ReportPeriod): string {
  const end = new Date(period.endExclusive.getTime() - 1);
  return `${localDate(period.start)} to ${localDate(end)}`;
}

function isRelevant(question: string, pattern: RegExp): boolean {
  return pattern.test(question);
}

export async function buildBusinessIntelligenceContext(businessId: string, question: string): Promise<BusinessIntelligenceContext> {
  const business = await Business.findOne().where("_id").equals(businessId).select("name businessCategory currency activeModules createdAt").lean();
  if (!business) throw new Error("Business context is no longer available");
  const activeModules = [...new Set([
    ...(business.activeModules ?? []),
    ...SYSTEM_MANAGED_BUSINESS_MODULES,
    "business_profile",
  ])];
  const businessObjectId = new mongoose.Types.ObjectId(businessId);
  const period = resolveBusinessQuestionPeriod(question);
  const label = periodLabel(period);
  const data: Record<string, unknown> = {};
  const sources: BusinessIntelligenceSource[] = [];
  const dataLimitations: string[] = [];
  const asksForOverview = /\b(performance|performing|overview|summary|grow|growth|improve|focus|opportunit|business doing)\b/i.test(question);
  const wantsCustomers = asksForOverview || isRelevant(question, /\bcustomer|client|retention|repeat purchase|loyalty|churn\b/i);
  const wantsInvoices = asksForOverview || isRelevant(question, /\brevenue|sales|invoice|invoiced|payment|paid|owe|overdue|profit|financial|cash flow\b/i);
  const wantsProducts = asksForOverview || isRelevant(question, /\bproduct|item|stock|inventory|selling|sell|restock\b/i);
  const wantsStore = asksForOverview || isRelevant(question, /\bonline|storefront|store order|order|checkout\b/i);
  const wantsCashback = asksForOverview || isRelevant(question, /\bcashback|loyalty\b/i);
  const wantsExpenses = isRelevant(question, /\bexpense|spending|cost|profit|financial\b/i);

  data.businessProfile = {
    name: business.name,
    category: business.businessCategory ?? "not specified",
    reportingCurrency: business.currency ?? "NGN",
    activeModules,
    timezone: "Africa/Lagos",
  };
  sources.push({ module: "business_profile", label: "Business profile and active modules" });

  if (wantsCustomers && activeModules.includes("crm")) {
    const customerFilter = { businessId: businessObjectId, role: UserRole.CUSTOMER, status: { $in: ["active", "pending"] as const }, archivedAt: { $exists: false } };
    const [total, activeCount, pendingCount, newInPeriod, purchasing] = await Promise.all([
      User.countDocuments(customerFilter),
      User.countDocuments({ ...customerFilter, status: "active" }),
      User.countDocuments({ ...customerFilter, status: "pending" }),
      User.countDocuments({ ...customerFilter, createdAt: { $gte: period.start, $lt: period.endExclusive } }),
      activeModules.includes("invoices") ? Invoice.aggregate([
        { $match: { businessId: businessObjectId, documentKind: "invoice", documentStatus: "issued", issuedAt: { $gte: period.start, $lt: period.endExclusive }, customerId: { $exists: true } } },
        { $group: { _id: "$customerId", invoiceCount: { $sum: 1 } } },
        { $group: { _id: null, purchasingCustomers: { $sum: 1 }, repeatInvoicedCustomers: { $sum: { $cond: [{ $gt: ["$invoiceCount", 1] }, 1, 0] } } } },
      ]) : Promise.resolve([]),
    ]);
    data.customers = {
      customersOnFile: total,
      activeRegisteredCustomers: activeCount,
      pendingCustomers: pendingCount,
      newCustomersInPeriod: newInPeriod,
      ...(activeModules.includes("invoices") ? {
        customersWithIssuedInvoicesInPeriod: purchasing[0]?.purchasingCustomers ?? 0,
        customersWithMultipleIssuedInvoicesInPeriod: purchasing[0]?.repeatInvoicedCustomers ?? 0,
        sourceNote: "Repeat activity is based on issued invoices only and is not a complete customer retention calculation.",
      } : {}),
    };
    sources.push({ module: "crm", label: "Active customer records and invoice-linked customer counts", period: label, recordsAnalyzed: total });
  } else if (wantsCustomers) {
    dataLimitations.push("Customer records are not available because the CRM module is not active.");
  }

  if (wantsInvoices && activeModules.includes("invoices")) {
    const [invoicesByCurrency, previousPeriodRevenue, receivables] = await Promise.all([
      getRevenueReport(businessId, period),
      getRevenueReport(businessId, priorPeriod(period)),
      Invoice.aggregate([
        { $match: { businessId: businessObjectId, documentKind: "invoice", documentStatus: "issued", paymentStatus: { $ne: "paid" } } },
        { $group: { _id: "$currency", count: { $sum: 1 }, totalAmountDue: { $sum: "$amountDue" }, overdueCount: { $sum: { $cond: [{ $lt: ["$dueDate", new Date()] }, 1, 0] } }, overdueAmountDue: { $sum: { $cond: [{ $lt: ["$dueDate", new Date()] }, "$amountDue", 0] } } } },
      ]),
    ]);
    data.invoicesAndRevenue = {
      selectedPeriod: {
        issuedInvoiceTotalsByCurrency: invoicesByCurrency.issuedInvoices,
        customerPaymentsByCurrency: invoicesByCurrency.customerPayments,
        ledgerRevenueByCurrency: invoicesByCurrency.ledgerRevenue,
        metricNote: invoicesByCurrency.note,
      },
      comparablePreviousPeriod: {
        issuedInvoiceTotalsByCurrency: previousPeriodRevenue.issuedInvoices,
        customerPaymentsByCurrency: previousPeriodRevenue.customerPayments,
        ledgerRevenueByCurrency: previousPeriodRevenue.ledgerRevenue,
      },
      currentOutstandingReceivablesByCurrency: receivables.map((row) => ({
        currency: row._id,
        unpaidOrPartiallyPaidInvoices: row.count,
        amountDue: Math.round((row.totalAmountDue + Number.EPSILON) * 100) / 100,
        overdueInvoices: row.overdueCount,
        overdueAmountDue: Math.round((row.overdueAmountDue + Number.EPSILON) * 100) / 100,
      })),
    };
    sources.push({ module: "invoices", label: "Issued invoice and recorded payment summaries", period: label });
  } else if (wantsInvoices) {
    dataLimitations.push("Invoice metrics are not available because the Invoices module is not active.");
  }

  if (wantsInvoices && activeModules.includes("reports")) {
    const profitLoss = await getProfitLossReport(businessId, period);
    data.profitAndLoss = {
      actualPostedLedgerActivityByCurrency: profitLoss.actualLedgerActivity,
      grossProfit: profitLoss.grossProfit,
      netProfit: profitLoss.netProfit,
      reliability: profitLoss.reliability,
    };
    sources.push({ module: "reports", label: "EarnStack profit-and-loss reporting engine", period: label, recordsAnalyzed: profitLoss.evidence.journalEntryCount });
    if (wantsExpenses) {
      const expenses = await getExpenseReport(businessId, period);
      const byCurrency = new Map<string, number>();
      for (const row of expenses.postedLedgerBreakdown) {
        if (["expense", "other_expense", "cost_of_goods_sold"].includes(row.type)) {
          byCurrency.set(row.currency, (byCurrency.get(row.currency) ?? 0) + row.amount);
        }
      }
      data.expenses = {
        postedLedgerExpenseTotalsByCurrency: [...byCurrency].map(([currency, amount]) => ({
          currency, amount: Math.round((amount + Number.EPSILON) * 100) / 100,
        })),
        accountingNote: expenses.note,
      };
      sources.push({ module: "reports", label: "Posted ledger expense totals", period: label });
    }
  } else if (wantsExpenses) {
    dataLimitations.push("Formal finance reports are unavailable because the Reports module is not active.");
  }

  if (wantsProducts && activeModules.includes("inventory")) {
    const [productCount, stockSummary] = await Promise.all([
      Product.countDocuments({ businessId: businessObjectId, status: "active" }),
      Product.aggregate([
        { $match: { businessId: businessObjectId, status: "active" } },
        { $lookup: {
          from: "inventorybalances",
          let: { product: "$_id" },
          pipeline: [
            { $match: { businessId: businessObjectId, $expr: { $eq: ["$productId", "$$product"] } } },
            { $group: { _id: null, quantity: { $sum: "$quantityOnHand" }, value: { $sum: "$inventoryValue" } } },
          ],
          as: "balance",
        } },
        { $set: { quantityOnHand: { $ifNull: [{ $first: "$balance.quantity" }, 0] }, inventoryValue: { $ifNull: [{ $first: "$balance.value" }, 0] } } },
        { $set: { isLow: { $and: [{ $gt: [{ $size: "$balance" }, 0] }, { $lte: ["$quantityOnHand", "$reorderLevel"] }] } } },
        { $facet: {
          summary: [{ $group: {
            _id: null,
            productsWithRecordedStock: { $sum: { $cond: [{ $gt: [{ $size: "$balance" }, 0] }, 1, 0] } },
            lowOrOutOfStockProducts: { $sum: { $cond: ["$isLow", 1, 0] } },
            totalUnitsOnHand: { $sum: "$quantityOnHand" },
            totalInventoryValue: { $sum: "$inventoryValue" },
          } }],
          lowStockItems: [
            { $match: { isLow: true } },
            { $sort: { quantityOnHand: 1, name: 1 } },
            { $limit: 10 },
            { $project: { _id: 0, name: 1, quantityOnHand: 1, reorderLevel: 1 } },
          ],
        } },
        { $project: { summary: { $first: "$summary" }, lowStockItems: 1 } },
      ]),
    ]);
    const inventory = {
      productsWithRecordedStock: stockSummary[0]?.summary?.productsWithRecordedStock ?? 0,
      lowOrOutOfStockProducts: stockSummary[0]?.summary?.lowOrOutOfStockProducts ?? 0,
      totalUnitsOnHand: stockSummary[0]?.summary?.totalUnitsOnHand ?? 0,
      totalInventoryValue: stockSummary[0]?.summary?.totalInventoryValue ?? 0,
      lowStockItems: stockSummary[0]?.lowStockItems ?? [],
    };
    data.inventory = { activeProducts: productCount, ...inventory, stockValueCurrency: business.currency ?? "NGN" };
    sources.push({ module: "inventory", label: "Active catalogue and inventory balance records", recordsAnalyzed: productCount });
    if (inventory.productsWithRecordedStock < productCount) dataLimitations.push("Some active products have no recorded stock balance; stock totals and low-stock counts only include products represented in inventory balances.");
  } else if (wantsProducts) {
    dataLimitations.push("Product and stock metrics are not available because the Inventory module is not active.");
  }

  if (wantsStore && activeModules.includes("online_store")) {
    const orders = await StoreOrder.aggregate([
      { $match: { businessId: businessObjectId, createdAt: { $gte: period.start, $lt: period.endExclusive } } },
      { $group: { _id: { status: "$status", paymentStatus: "$paymentStatus", currency: "$currency" }, count: { $sum: 1 }, total: { $sum: "$total" } } },
      { $sort: { "_id.currency": 1, "_id.status": 1 } },
    ]);
    data.onlineOrders = {
      orderStatusAndPaymentSummaries: orders.map((row) => ({
        status: row._id.status,
        paymentStatus: row._id.paymentStatus,
        currency: row._id.currency,
        count: row.count,
        grossOrderValue: Math.round((row.total + Number.EPSILON) * 100) / 100,
      })),
      period: label,
      note: "Online order totals are separate from invoices and are not added to invoice revenue.",
    };
    sources.push({ module: "online_store", label: "Online store order status summaries", period: label });
  } else if (wantsStore) {
    dataLimitations.push("Online order data is unavailable because the Online Store module is not active.");
  }

  if (wantsCashback && activeModules.includes("cashback")) {
    const [transactions, outstandingBalance] = await Promise.all([
      WalletTransaction.aggregate([
        { $match: { businessId: businessObjectId, createdAt: { $gte: period.start, $lt: period.endExclusive } } },
        { $group: { _id: "$type", transactions: { $sum: 1 }, amount: { $sum: { $cond: [{ $eq: ["$type", "credit"] }, { $ifNull: ["$cashbackAmount", "$amount"] }, "$amount"] } } } },
      ]),
      Wallet.aggregate([{ $match: { businessId: businessObjectId } }, { $group: { _id: null, totalCustomerWalletBalance: { $sum: "$balance" }, wallets: { $sum: 1 } } }]),
    ]);
    data.cashbackAndWallet = {
      walletTransactionsInPeriod: transactions.map((row) => ({ type: row._id, count: row.transactions, amount: Math.round((row.amount + Number.EPSILON) * 100) / 100 })),
      currentWalletBalances: {
        customersWithWallets: outstandingBalance[0]?.wallets ?? 0,
        totalBalance: Math.round(((outstandingBalance[0]?.totalCustomerWalletBalance ?? 0) + Number.EPSILON) * 100) / 100,
        currency: business.currency ?? "NGN",
      },
      note: "Wallet activity is not proof of cashback-attributed sales or retention impact.",
    };
    sources.push({ module: "cashback", label: "Wallet transaction and current balance summaries", period: label });
  } else if (wantsCashback) {
    dataLimitations.push("Cashback and wallet metrics are unavailable because the Cashback module is not active.");
  }

  return {
    business: {
      name: business.name,
      category: business.businessCategory ?? undefined,
      currency: business.currency ?? "NGN",
      activeModules,
      createdAt: business.createdAt,
    },
    period: { from: localDate(period.start), to: localDate(new Date(period.endExclusive.getTime() - 1)), timezone: "Africa/Lagos" },
    data,
    sources,
    dataLimitations: [...new Set(dataLimitations)],
  };
}

export async function getBusinessIntelligenceAvailability(businessId: string) {
  const business = await Business.findOne().where("_id").equals(businessId).select("activeModules").lean();
  if (!business) throw new Error("Business context is no longer available");
  const modules = new Set([
    ...(business.activeModules ?? []),
    ...SYSTEM_MANAGED_BUSINESS_MODULES,
    "business_profile",
  ]);
  return {
    timezone: "Africa/Lagos",
    availableSources: ["business_profile", ...["crm", "invoices", "inventory", "cashback", "online_store", "reports"].filter((module) => modules.has(module))],
    notAvailableYet: ["Point-of-sale sales, branch-level analytics, customer PII, staff performance, appointment/task/purchasing modules, and reliable profit calculations are not included in this initial Business Intelligence release."],
  };
}
