import { Router } from "express";
import {
  cancelBusinessSubscriptionRenewal,
  getBusinessPromotionEligibility,
  getBusinessSubscriptionEntitlements,
  getCurrentBusinessSubscription,
  getSubscriptionPlans,
  initializeBusinessSubscriptionCheckout,
  listBusinessSubscriptionPayments,
  selectBusinessSubscriptionModules,
  startBusinessFreeTrial,
  validateBusinessPromotion,
  verifyBusinessSubscriptionCheckout,
} from "../controllers/business-subscription.controller.js";
import { createFreeSubscription, getMySubscription } from "../controllers/subscription.controller.js";
import { authenticate } from "../middleware/authenticate.js";

export const subscriptionRouter = Router();
subscriptionRouter.use(authenticate);
subscriptionRouter.get("/me", getMySubscription);
subscriptionRouter.post("/create", createFreeSubscription);
subscriptionRouter.get("/plans", getSubscriptionPlans);
subscriptionRouter.get("/current", getCurrentBusinessSubscription);
subscriptionRouter.get("/entitlements", getBusinessSubscriptionEntitlements);
subscriptionRouter.post("/trial/start", startBusinessFreeTrial);
subscriptionRouter.post("/modules/select", selectBusinessSubscriptionModules);
subscriptionRouter.post("/promo/validate", validateBusinessPromotion);
subscriptionRouter.get("/promo/eligibility", getBusinessPromotionEligibility);
subscriptionRouter.post("/checkout/initialize", initializeBusinessSubscriptionCheckout);
subscriptionRouter.post("/checkout/verify", verifyBusinessSubscriptionCheckout);
subscriptionRouter.post("/cancel-renewal", cancelBusinessSubscriptionRenewal);
subscriptionRouter.get("/payments", listBusinessSubscriptionPayments);
