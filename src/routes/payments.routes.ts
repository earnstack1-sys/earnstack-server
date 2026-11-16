import { Router } from "express";
import { authenticate } from "../middleware/authenticate.js";
import { requireBusinessModule } from "../middleware/require-business-module.js";
import { createManualPayment, getPaymentOverview, listPaymentTransactions, verifyManualPayment } from "../controllers/payments.controller.js";

export const paymentsRouter = Router();
paymentsRouter.use(authenticate);
paymentsRouter.use(requireBusinessModule("payments"));
paymentsRouter.get("/overview", getPaymentOverview);
paymentsRouter.get("/transactions", listPaymentTransactions);
paymentsRouter.post("/manual", createManualPayment);
paymentsRouter.post("/transactions/:id/verify", verifyManualPayment);
