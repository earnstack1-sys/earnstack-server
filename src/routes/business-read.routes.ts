import { Router } from "express";
import { getCashbackSettings, listCustomers, listTransactions, listWallets, updateCashbackSettings } from "../controllers/business-read.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { createCustomer, deleteCustomer, getCustomerDetails, getCustomerTransactions, getCustomerWallet, updateCustomer } from "../controllers/customer.controller.js";
import { createWalletTransaction } from "../controllers/wallet-transaction.controller.js";
import {
  createLeaveRequest,
  createStaff,
  decideLeaveRequest,
  deleteStaff,
  listLeaveRequests,
  listStaff,
  listStaffActivity,
  updateStaff,
  updateStaffRole,
} from "../controllers/staff.controller.js";
import { createBusiness, getBusiness } from "../controllers/business.controller.js";
import { getCampaignRecipients, getMarketingOverview, getMarketingSegments, listCampaigns, queueCampaign } from "../controllers/campaign.controller.js";
import { getCashbackAnalytics } from "../controllers/cashback-analytics.controller.js";
import { getBusinessAnalytics } from "../controllers/business-analytics.controller.js";
import { deleteCampaign, editCampaign, pauseCampaign, resumeCampaign, resendCampaign, resendCampaignExternal } from "../controllers/campaign-management.controller.js";
import { activateBusinessModule, deactivateBusinessModule, listAvailableBusinessModules, listBusinessModules } from "../controllers/business-modules.controller.js";
import { UserRole } from "../models/User.js";
import { ApiError } from "../utils/ApiError.js";
import { requireBusinessModule } from "../middleware/require-business-module.js";
import { getMarketingIntegrations, getWhatsAppTemplates, saveMarketingIntegrations, testResendIntegration, testWhatsAppIntegration } from "../controllers/marketing-integration.controller.js";

export const businessReadRouter = Router();
businessReadRouter.use(authenticate);
businessReadRouter.get("/", getBusiness);
businessReadRouter.post("/", createBusiness);
businessReadRouter.get("/modules/available", listAvailableBusinessModules);
businessReadRouter.get("/modules", listBusinessModules);
businessReadRouter.post("/modules/:moduleId/activate", (req, _res, next) => req.auth?.role === UserRole.BUSINESS_ADMIN ? next() : next(new ApiError(403, "Business admin access required")), activateBusinessModule);
businessReadRouter.post("/modules/:moduleId/deactivate", (req, _res, next) => req.auth?.role === UserRole.BUSINESS_ADMIN ? next() : next(new ApiError(403, "Business admin access required")), deactivateBusinessModule);
businessReadRouter.use("/customer", requireBusinessModule("crm"));
businessReadRouter.get("/customer", listCustomers);
businessReadRouter.post("/customer", createCustomer);
businessReadRouter.put("/customer", updateCustomer);
businessReadRouter.patch("/customer", getCustomerDetails);
businessReadRouter.delete("/customer", deleteCustomer);
businessReadRouter.get("/customer/:id", getCustomerDetails);
businessReadRouter.get("/customer/:id/wallet", getCustomerWallet);
businessReadRouter.get("/customer/:id/transactions", getCustomerTransactions);
businessReadRouter.use("/wallet", requireBusinessModule("cashback"));
businessReadRouter.get("/wallet", listWallets);
businessReadRouter.use("/transactions", requireBusinessModule("cashback"));
businessReadRouter.get("/transactions", listTransactions);
businessReadRouter.use("/cashback", requireBusinessModule("cashback"));
businessReadRouter.get("/cashback", getCashbackSettings);
businessReadRouter.post("/cashback", updateCashbackSettings);
businessReadRouter.post("/wallet/transaction", requireBusinessModule("cashback"), createWalletTransaction);
businessReadRouter.use("/staff", requireBusinessModule("team"));
businessReadRouter.get("/staff", listStaff);
businessReadRouter.post("/staff", createStaff);
businessReadRouter.put("/staff", updateStaff);
businessReadRouter.patch("/staff/role", updateStaffRole);
businessReadRouter.delete("/staff", deleteStaff);
businessReadRouter.get("/staff/activity", listStaffActivity);
businessReadRouter.get("/staff/leaves", listLeaveRequests);
businessReadRouter.post("/staff/leaves", createLeaveRequest);
businessReadRouter.patch("/staff/leaves/:id/decision", decideLeaveRequest);
businessReadRouter.use("/campaigns", requireBusinessModule("marketing"));
businessReadRouter.get("/campaigns/integrations", getMarketingIntegrations);
businessReadRouter.put("/campaigns/integrations", saveMarketingIntegrations);
businessReadRouter.post("/campaigns/integrations/email/test", testResendIntegration);
businessReadRouter.post("/campaigns/integrations/whatsapp/test", testWhatsAppIntegration);
businessReadRouter.get("/campaigns/integrations/whatsapp/templates", getWhatsAppTemplates);
businessReadRouter.get("/campaigns", listCampaigns);
businessReadRouter.post("/campaigns", queueCampaign);
businessReadRouter.get("/campaigns/segments", getMarketingSegments);
businessReadRouter.get("/campaigns/overview", getMarketingOverview);
businessReadRouter.get("/campaigns/:id/recipients", getCampaignRecipients);
businessReadRouter.post("/campaigns/:id/pause", pauseCampaign);
businessReadRouter.post("/campaigns/:id/resume", resumeCampaign);
businessReadRouter.post("/campaigns/:id", resendCampaign);
businessReadRouter.post("/campaigns/:id/resend", resendCampaignExternal);
businessReadRouter.put("/campaigns/:id/edit", editCampaign);
businessReadRouter.delete("/campaigns/:id/delete", deleteCampaign);
businessReadRouter.get("/cashback-analytics", requireBusinessModule("cashback"), getCashbackAnalytics);
businessReadRouter.get("/analytics", requireBusinessModule("reports"), getBusinessAnalytics);
