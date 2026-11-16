import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { authenticate } from "../../middleware/authenticate.js";
import { requireBusinessModule } from "../../middleware/require-business-module.js";
import {
  answerBusinessIntelligenceQuestion,
  createBusinessIntelligenceConversation,
  deleteBusinessIntelligenceConversation,
  getBusinessIntelligenceAvailability,
  getBusinessIntelligenceConversation,
  getBusinessIntelligenceOverview,
  getBusinessIntelligencePermission,
  getBusinessIntelligenceSettings,
  grantBusinessIntelligencePermission,
  listBusinessIntelligenceConversations,
  rateBusinessIntelligenceMessage,
  revokeBusinessIntelligencePermission,
  updateBusinessIntelligenceConversation,
} from "./business-intelligence.controller.js";

export const businessIntelligenceRouter = Router();
businessIntelligenceRouter.use(authenticate);
businessIntelligenceRouter.use(requireBusinessModule("reports"));
const businessIntelligenceUserChatLimit = rateLimit({
  windowMs: 15 * 60_000,
  limit: 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: (req) => req.auth!.userId,
  message: { error: { code: "BUSINESS_INTELLIGENCE_USER_RATE_LIMIT", message: "You've sent several AI requests recently. Please wait a moment before asking again." } },
});
const businessIntelligenceBusinessChatLimit = rateLimit({
  windowMs: 24 * 60 * 60_000,
  limit: 300,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: (req) => req.auth!.businessId!,
  message: { error: { code: "BUSINESS_INTELLIGENCE_BUSINESS_RATE_LIMIT", message: "This business has reached its daily Business Intelligence request limit." } },
});

businessIntelligenceRouter.get("/permission", getBusinessIntelligencePermission);
businessIntelligenceRouter.post("/permission/grant", grantBusinessIntelligencePermission);
businessIntelligenceRouter.post("/permission/revoke", revokeBusinessIntelligencePermission);
businessIntelligenceRouter.get("/settings", getBusinessIntelligenceSettings);
businessIntelligenceRouter.get("/data-availability", getBusinessIntelligenceAvailability);
businessIntelligenceRouter.get("/overview", getBusinessIntelligenceOverview);
businessIntelligenceRouter.get("/conversations", listBusinessIntelligenceConversations);
businessIntelligenceRouter.post("/conversations", createBusinessIntelligenceConversation);
businessIntelligenceRouter.get("/conversations/:id", getBusinessIntelligenceConversation);
businessIntelligenceRouter.patch("/conversations/:id", updateBusinessIntelligenceConversation);
businessIntelligenceRouter.delete("/conversations/:id", deleteBusinessIntelligenceConversation);
businessIntelligenceRouter.patch("/conversations/:id/messages/:messageId/feedback", rateBusinessIntelligenceMessage);
businessIntelligenceRouter.post("/chat", businessIntelligenceUserChatLimit, businessIntelligenceBusinessChatLimit, answerBusinessIntelligenceQuestion);
