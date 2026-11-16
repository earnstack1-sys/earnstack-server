import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import {
  adminLogin,
  adminLogout,
  adminMe,
  authenticatePlatformAdmin,
  requireAdminPermission,
  verifyAdminOrigin,
} from "./admin.auth.js";
import {
  createAdminPromotion,
  createPlatformAdministrator,
  updateAdminPromotion,
  deleteAdminPromotion,
  getAdminBusiness,
  getAdminDashboard,
  getAdminPromotion,
  getAdminSystemStatus,
  getAdminUser,
  listAdminAuditLogs,
  listAdminBusinesses,
  listAdminModules,
  listAdminPayments,
  listAdminPromotions,
  listAdminSubscriptions,
  listAdminUsers,
  listPlatformAdministrators,
  updatePlatformAdministratorStatus,
  updateAdminBusinessSuspension,
  revokeAdminUserSessions,
  updateAdminSubscriptionStatus,
} from "./admin.controller.js";
import type { AdminPermission } from "./admin.permissions.js";
import {
  deleteAdminModelRecord,
  listAdminDataModels,
  listAdminModelRecords,
  updateAdminModelRecord,
} from "./admin.data.controller.js";

export const adminRouter = Router();
const loginLimit = rateLimit({ windowMs: 15 * 60_000, limit: 6, standardHeaders: "draft-7", legacyHeaders: false });

adminRouter.post("/auth/login", loginLimit, (req, _res, next) => {
  try { verifyAdminOrigin(req); next(); } catch (error) { next(error); }
}, adminLogin);
adminRouter.use(authenticatePlatformAdmin);
adminRouter.get("/auth/me", adminMe);
adminRouter.post("/auth/logout", (req, _res, next) => {
  try { verifyAdminOrigin(req); next(); } catch (error) { next(error); }
}, adminLogout);

function protect(permission: AdminPermission) {
  return requireAdminPermission(permission);
}

adminRouter.get("/dashboard", protect("dashboard.view"), getAdminDashboard);
adminRouter.get("/models", protect("records.view"), listAdminDataModels);
adminRouter.get("/models/:modelName/records", protect("records.view"), listAdminModelRecords);
adminRouter.patch("/models/:modelName/records/:recordId", protect("records.edit"), updateAdminModelRecord);
adminRouter.delete("/models/:modelName/records/:recordId", protect("records.delete"), deleteAdminModelRecord);
adminRouter.get("/businesses", protect("businesses.view"), listAdminBusinesses);
adminRouter.get("/businesses/:businessId", protect("businesses.view"), getAdminBusiness);
adminRouter.patch("/businesses/:businessId/status", protect("businesses.manage"), updateAdminBusinessSuspension);
adminRouter.get("/users", protect("users.view"), listAdminUsers);
adminRouter.get("/users/:userId", protect("users.view"), getAdminUser);
adminRouter.post("/users/:userId/revoke-sessions", protect("users.manage"), revokeAdminUserSessions);
adminRouter.get("/subscriptions", protect("subscriptions.view"), listAdminSubscriptions);
adminRouter.patch("/subscriptions/:businessId/status", protect("subscriptions.manage"), updateAdminSubscriptionStatus);
adminRouter.get("/payments", protect("payments.view"), listAdminPayments);
adminRouter.get("/modules", protect("modules.view"), listAdminModules);
adminRouter.get("/promotions", protect("promotions.view"), listAdminPromotions);
adminRouter.get("/promotions/:promotionId", protect("promotions.view"), getAdminPromotion);
adminRouter.post("/promotions", protect("promotions.create"), createAdminPromotion);
adminRouter.patch("/promotions/:promotionId", protect("promotions.edit"), updateAdminPromotion);
adminRouter.delete("/promotions/:promotionId", protect("promotions.delete"), deleteAdminPromotion);
adminRouter.get("/audit-logs", protect("audit_logs.view"), listAdminAuditLogs);
adminRouter.get("/system-health", protect("settings.view"), getAdminSystemStatus);
adminRouter.get("/administrators", protect("administrators.manage"), listPlatformAdministrators);
adminRouter.post("/administrators", protect("administrators.manage"), createPlatformAdministrator);
adminRouter.patch("/administrators/:adminId/status", protect("administrators.manage"), updatePlatformAdministratorStatus);
