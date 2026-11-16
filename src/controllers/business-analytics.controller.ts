import type { RequestHandler } from "express";
import { Types } from "mongoose";
import { Business } from "../models/Business.js";
import { User, UserRole } from "../models/User.js";
import { Wallet } from "../models/Wallet.js";
import { WalletTransaction } from "../models/WalletTransaction.js";

export const getBusinessAnalytics: RequestHandler = async (req, res) => {
  if (!req.auth?.businessId || req.auth.role !== UserRole.BUSINESS_ADMIN) { res.status(403).json({ success: false, error: "Business administrator access is required" }); return; }
  if (!Types.ObjectId.isValid(req.auth.businessId)) { res.status(400).json({ success: false, error: "Invalid business context" }); return; }
  const businessId = new Types.ObjectId(req.auth.businessId);
  const business = await Business.findOne().where("_id").equals(businessId);
  if (!business) { res.status(404).json({ success: false, error: "Business not found" }); return; }
  const range = typeof req.query.range === "string" ? req.query.range : "12months";
  const endDate = new Date();
  const startDate = new Date(endDate);
  switch (range) {
    case "7days": startDate.setDate(startDate.getDate() - 7); break;
    case "30days": startDate.setDate(startDate.getDate() - 30); break;
    case "3months": startDate.setMonth(startDate.getMonth() - 3); break;
    case "6months": startDate.setMonth(startDate.getMonth() - 6); break;
    default: startDate.setMonth(startDate.getMonth() - 12);
  }
  const userRangeMatch = { businessId, createdAt: { $gte: startDate, $lte: endDate } } as const;
  const transactionRangeMatch = { businessId, createdAt: { $gte: startDate, $lte: endDate } } as const;
  const [staffCount, customerCount, walletBalanceAgg, transactionCount, staffGrowth, customerGrowth, transactionGrowth, activeCustomers, topCustomers, dailyAverageTransactions, cashbackStats] = await Promise.all([
    User.countDocuments().where("businessId").equals(businessId).where("role").equals(UserRole.STAFF),
    User.countDocuments().where("businessId").equals(businessId).where("role").equals(UserRole.CUSTOMER),
    Wallet.aggregate([{ $match: { businessId } }, { $group: { _id: null, totalBalance: { $sum: "$balance" } } }]),
    WalletTransaction.countDocuments().where("businessId").equals(businessId),
    User.aggregate([{ $match: { ...userRangeMatch, role: UserRole.STAFF } }, { $group: { _id: { year: { $year: "$createdAt" }, month: { $month: "$createdAt" } }, count: { $sum: 1 } } }, { $sort: { "_id.year": 1, "_id.month": 1 } }]),
    User.aggregate([{ $match: { ...userRangeMatch, role: UserRole.CUSTOMER } }, { $group: { _id: { year: { $year: "$createdAt" }, month: { $month: "$createdAt" } }, count: { $sum: 1 } } }, { $sort: { "_id.year": 1, "_id.month": 1 } }]),
    WalletTransaction.aggregate([{ $match: transactionRangeMatch }, { $group: { _id: { year: { $year: "$createdAt" }, month: { $month: "$createdAt" }, type: "$type" }, count: { $sum: 1 }, totalAmount: { $sum: { $cond: [{ $eq: ["$type", "credit"] }, { $ifNull: ["$cashbackAmount", 0] }, "$amount"] } } } }, { $sort: { "_id.year": 1, "_id.month": 1 } }]),
    Wallet.countDocuments().where("businessId").equals(businessId).where("balance").gt(0),
    WalletTransaction.aggregate([{ $match: { businessId } }, { $group: { _id: "$customerId", totalTransactions: { $sum: 1 }, totalAmount: { $sum: { $cond: [{ $eq: ["$type", "credit"] }, { $ifNull: ["$cashbackAmount", 0] }, "$amount"] } } } }, { $sort: { totalAmount: -1 } }, { $limit: 5 }, { $lookup: { from: "users", localField: "_id", foreignField: "_id", as: "customer" } }, { $unwind: "$customer" }, { $project: { name: "$customer.name", email: "$customer.email", totalTransactions: 1, totalAmount: 1 } }]),
    WalletTransaction.aggregate([{ $match: transactionRangeMatch }, { $group: { _id: { date: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } } }, count: { $sum: 1 } } }, { $group: { _id: null, average: { $avg: "$count" } } }]),
    WalletTransaction.aggregate([{ $match: { businessId } }, { $facet: { credits: [{ $match: { type: "credit" } }, { $group: { _id: null, total: { $sum: { $ifNull: ["$cashbackAmount", 0] } }, count: { $sum: 1 }, average: { $avg: { $ifNull: ["$cashbackAmount", 0] } }, max: { $max: { $ifNull: ["$cashbackAmount", 0] } } } }], debits: [{ $match: { type: "debit" } }, { $group: { _id: null, total: { $sum: "$amount" }, count: { $sum: 1 }, average: { $avg: "$amount" }, max: { $max: "$amount" } } }] } }]),
  ]);
  res.json({ totals: { staffs: staffCount, customers: customerCount, transactions: transactionCount, walletBalance: walletBalanceAgg[0]?.totalBalance || 0, activeCustomers }, growth: { staffGrowth, customerGrowth, transactionGrowth }, insights: { topCustomers, dailyAverageTransactions: dailyAverageTransactions[0]?.average || 0, cashbackStats: { credits: cashbackStats[0]?.credits[0] || { total: 0, count: 0, average: 0, max: 0 }, debits: cashbackStats[0]?.debits[0] || { total: 0, count: 0, average: 0, max: 0 } } }, period: { range, startDate: startDate.toISOString(), endDate: endDate.toISOString() } });
};
