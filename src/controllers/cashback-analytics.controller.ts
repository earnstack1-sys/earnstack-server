import type { RequestHandler } from "express";
import { Business } from "../models/Business.js";
import { UserRole } from "../models/User.js";
import { WalletTransaction } from "../models/WalletTransaction.js";

type Range = { start: Date; end: Date };
const dayStart = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());
const dayEnd = (date: Date) =>
  new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + 1,
    0,
    0,
    0,
    -1,
  );
const weekStart = (date: Date) => {
  const value = dayStart(date);
  value.setDate(value.getDate() - ((value.getDay() + 6) % 7));
  return value;
};
const monthStart = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), 1);
const yearStart = (date: Date) => new Date(date.getFullYear(), 0, 1);
const shift = (
  date: Date,
  unit: "day" | "week" | "month" | "year",
  amount: number,
) => {
  const value = new Date(date);
  if (unit === "day") value.setDate(value.getDate() + amount);
  if (unit === "week") value.setDate(value.getDate() + amount * 7);
  if (unit === "month") value.setMonth(value.getMonth() + amount);
  if (unit === "year") value.setFullYear(value.getFullYear() + amount);
  return value;
};

export const getCashbackAnalytics: RequestHandler = async (req, res) => {
  if (
    !req.auth?.businessId ||
    req.auth.role !== UserRole.BUSINESS_ADMIN
  ) {
    res
      .status(403)
      .json({
        success: false,
        error: "You are not authorized to perform this action",
      });
    return;
  }
  const business = await Business.findOne()
    .where("_id")
    .equals(req.auth.businessId)
    .select("_id");
  if (!business) {
    res.status(404).json({ success: false, error: "Business not found" });
    return;
  }
  const period =
    typeof req.query.period === "string" ? req.query.period : "today";
  const now = new Date();
  let range: Range | null = null;
  if (period === "custom") {
    const start = new Date(String(req.query.startDate ?? ""));
    const end = new Date(String(req.query.endDate ?? ""));
    if (
      Number.isNaN(start.getTime()) ||
      Number.isNaN(end.getTime()) ||
      end < start
    ) {
      res
        .status(400)
        .json({
          success: false,
          error: "Valid custom start and end dates are required",
        });
      return;
    }
    range = { start, end };
  } else {
    switch (period) {
      case "today":
        range = { start: dayStart(now), end: dayEnd(now) };
        break;
      case "yesterday": {
        const date = shift(now, "day", -1);
        range = { start: dayStart(date), end: dayEnd(date) };
        break;
      }
      case "week":
        range = {
          start: weekStart(now),
          end: dayEnd(shift(weekStart(now), "day", 6)),
        };
        break;
      case "lastWeek": {
        const date = shift(now, "week", -1);
        range = {
          start: weekStart(date),
          end: dayEnd(shift(weekStart(date), "day", 6)),
        };
        break;
      }
      case "month":
        range = {
          start: monthStart(now),
          end: dayEnd(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
        };
        break;
      case "lastMonth": {
        const date = shift(now, "month", -1);
        range = {
          start: monthStart(date),
          end: dayEnd(new Date(date.getFullYear(), date.getMonth() + 1, 0)),
        };
        break;
      }
      case "year":
        range = {
          start: yearStart(now),
          end: dayEnd(new Date(now.getFullYear(), 11, 31)),
        };
        break;
      case "lastYear": {
        const date = shift(now, "year", -1);
        range = {
          start: yearStart(date),
          end: dayEnd(new Date(date.getFullYear(), 11, 31)),
        };
        break;
      }
      case "all":
        range = null;
        break;
      default:
        range = { start: dayStart(now), end: dayEnd(now) };
    }
  }
  const chartStart = monthStart(shift(now, "month", -11));
  const filterStart =
    range?.start && range.start.getTime() < chartStart.getTime()
      ? range.start
      : chartStart;
  const txQuery = WalletTransaction.find()
    .where("businessId")
    .equals(business._id)
    .where("createdAt")
    .gte(filterStart.getTime())
    .lte((range?.end ?? dayEnd(now)).getTime())
    .populate("customerId", "name email phone")
    .sort({ createdAt: -1 });
  const historical = await txQuery;
  const inPeriod = range
    ? historical.filter(
        (tx) =>
          tx.createdAt.getTime() >= range!.start.getTime() &&
          tx.createdAt.getTime() <= range!.end.getTime(),
      )
    : await WalletTransaction.find()
        .where("businessId")
        .equals(business._id)
        .populate("customerId", "name email phone")
        .sort({ createdAt: -1 });
  const credits = inPeriod.filter((tx) => tx.type === "credit");
  const debits = inPeriod.filter((tx) => tx.type === "debit");
  const sum = (
    items: typeof inPeriod,
    amount: (item: (typeof inPeriod)[number]) => number,
  ) => items.reduce((total, item) => total + amount(item), 0);
  const summarize = (items: typeof historical) => ({
    credits: sum(
      items.filter((tx) => tx.type === "credit"),
      (tx) => tx.cashbackAmount ?? 0,
    ),
    debits: sum(
      items.filter((tx) => tx.type === "debit"),
      (tx) => tx.amount,
    ),
  });
  const dailyData = Array.from({ length: 7 }, (_, index) => {
    const date = dayStart(shift(now, "day", index - 6));
    const end = dayEnd(date);
    const stats = summarize(
      historical.filter(
        (tx) =>
          tx.createdAt.getTime() >= date.getTime() &&
          tx.createdAt.getTime() <= end.getTime(),
      ),
    );
    return { date: date.toISOString().split("T")[0], ...stats };
  });
  const thisWeek = weekStart(now);
  const weeklyData = Array.from({ length: 4 }, (_, index) => {
    const start = shift(thisWeek, "week", index - 3);
    const end = dayEnd(shift(start, "day", 6));
    return {
      week: `Week ${index + 1}`,
      ...summarize(
        historical.filter(
          (tx) =>
            tx.createdAt.getTime() >= start.getTime() &&
            tx.createdAt.getTime() <= end.getTime(),
        ),
      ),
    };
  });
  const monthlyData = Array.from({ length: 12 }, (_, index) => {
    const start = monthStart(shift(now, "month", index - 11));
    const end = dayEnd(new Date(start.getFullYear(), start.getMonth() + 1, 0));
    return {
      month: start.toLocaleString("default", {
        month: "short",
        year: "2-digit",
      }),
      ...summarize(
        historical.filter(
          (tx) =>
            tx.createdAt.getTime() >= start.getTime() &&
            tx.createdAt.getTime() <= end.getTime(),
        ),
      ),
    };
  });
  const customerKey = (tx: (typeof inPeriod)[number]) =>
    typeof tx.customerId === "object" && tx.customerId
      ? String(tx.customerId._id)
      : String(tx.customerId);
  res.json({
    success: true,
    data: {
      summary: {
        totalCredits: sum(credits, (tx) => tx.cashbackAmount ?? 0),
        totalDebits: sum(debits, (tx) => tx.amount),
        netCashback:
          sum(credits, (tx) => tx.cashbackAmount ?? 0) -
          sum(debits, (tx) => tx.amount),
        transactionCount: inPeriod.length,
        uniqueCustomersCredited: new Set(credits.map(customerKey)).size,
        uniqueCustomersDebited: new Set(debits.map(customerKey)).size,
        period,
        startDate: range?.start ?? null,
        endDate: range?.end ?? null,
      },
      transactions: inPeriod.slice(0, 50),
      charts: { daily: dailyData, weekly: weeklyData, monthly: monthlyData },
    },
  });
};
