import type { RequestHandler } from "express";
import { UserRole } from "../models/User.js";
import { ApiError } from "../utils/ApiError.js";
import { getDailyBusinessSummary, getExpenseReport, getProfitLossReport, getRevenueReport, getSalesReport, parseReportPeriod, priorPeriod } from "../services/reporting.service.js";

function businessId(req: Parameters<RequestHandler>[0]) {
  if (!req.auth?.businessId || req.auth.role !== UserRole.BUSINESS_ADMIN) throw new ApiError(403, "Business administrator reporting access is required", "REPORT_ACCESS_DENIED");
  return req.auth.businessId;
}
function period(req: Parameters<RequestHandler>[0]) {
  try { return parseReportPeriod(req.query.from, req.query.to); }
  catch (error) { throw new ApiError(400, error instanceof Error ? error.message : "Invalid reporting period", "INVALID_REPORT_PERIOD"); }
}

export const revenueReport: RequestHandler = async (req, res) => res.json(await getRevenueReport(businessId(req), period(req)));
export const salesReport: RequestHandler = async (req, res) => res.json(await getSalesReport(businessId(req), period(req)));
export const expenseReport: RequestHandler = async (req, res) => res.json(await getExpenseReport(businessId(req), period(req)));
export const profitLossReport: RequestHandler = async (req, res) => {
  const id = businessId(req); const selectedPeriod = period(req); const current = await getProfitLossReport(id, selectedPeriod);
  if (req.query.compare === "previous") {
    const previous = await getProfitLossReport(id, priorPeriod(selectedPeriod));
    res.json({ ...current, comparison: { period: previous.period, actualLedgerActivity: previous.actualLedgerActivity } }); return;
  }
  res.json(current);
};
export const dailyBusinessSummary: RequestHandler = async (req, res) => {
  try { res.json(await getDailyBusinessSummary(businessId(req), req.query.date)); }
  catch (error) { throw new ApiError(400, error instanceof Error ? error.message : "Could not build daily summary", "INVALID_SUMMARY_DATE"); }
};
export const reportsOverview: RequestHandler = async (req, res) => {
  const id = businessId(req); const selectedPeriod = period(req);
  const [revenue, sales, expenses, profitLoss] = await Promise.all([getRevenueReport(id, selectedPeriod), getSalesReport(id, selectedPeriod), getExpenseReport(id, selectedPeriod), getProfitLossReport(id, selectedPeriod)]);
  res.json({ reportType: "business_overview", period: { from: selectedPeriod.start, toExclusive: selectedPeriod.endExclusive }, generatedAt: new Date(), revenue, sales, expenses, profitReliability: profitLoss.reliability });
};
