import { Router } from "express";
import { healthRouter } from "./health.routes.js";
import { contactRouter } from "./contact.routes.js";
import { authPublicRouter } from "./auth-public.routes.js";
import { authRouter } from "./auth.routes.js";
import { userRouter } from "./user.routes.js";
import { securityRouter } from "./security.routes.js";
import { subscriptionRouter } from "./subscription.routes.js";
import { businessReadRouter } from "./business-read.routes.js";
import { platformRouter } from "./platform.routes.js";
import { handleSesSns } from "../controllers/ses-webhook.controller.js";
import { campaignPublicRouter } from "./campaign-public.routes.js";
import { invoiceRouter, publicInvoiceRouter } from "./invoice.routes.js";
import { inventoryRouter } from "./inventory.routes.js";
import { financeRouter } from "./finance.routes.js";
import { paymentsRouter } from "./payments.routes.js";
import { posRouter } from "./pos.routes.js";
import { reportsRouter } from "./reports.routes.js";
import {
  productsRouter,
  publicStoreRouter,
  storeRouter,
} from "./store.routes.js";
import { developerManagementRouter } from "./developer-api.routes.js";
import { businessIntelligenceRouter } from "../modules/business-intelligence/business-intelligence.routes.js";
import {
  getPublicSubscriptionPromotions,
  handlePaystackSubscriptionWebhook,
} from "../controllers/business-subscription.controller.js";

export const apiRouter = Router();
apiRouter.use(healthRouter);
apiRouter.use(contactRouter);
apiRouter.use("/auth", authPublicRouter);
apiRouter.use("/auth", authRouter);
apiRouter.use("/user", userRouter);
apiRouter.use("/security", securityRouter);
apiRouter.get(
  "/subscriptions/public-promotions",
  getPublicSubscriptionPromotions,
);
apiRouter.use("/subscriptions", subscriptionRouter);
apiRouter.post("/webhooks/paystack", handlePaystackSubscriptionWebhook);
apiRouter.use("/business/campaigns/unsubscribe", campaignPublicRouter);
apiRouter.use("/public/invoices", publicInvoiceRouter);
apiRouter.use("/public/stores", publicStoreRouter);
apiRouter.use("/invoices", invoiceRouter);
apiRouter.use("/products", productsRouter);
apiRouter.use("/business/store", storeRouter);
apiRouter.use("/business/developers", developerManagementRouter);
apiRouter.use("/business-intelligence", businessIntelligenceRouter);
apiRouter.use("/inventory", inventoryRouter);
apiRouter.use("/finance", financeRouter);
apiRouter.use("/payments", paymentsRouter);
apiRouter.use("/pos", posRouter);
apiRouter.use("/reports", reportsRouter);
apiRouter.use("/business", businessReadRouter);
apiRouter.use("/platform", platformRouter);
apiRouter.post("/webhooks/ses", handleSesSns);
