import { Router } from "express";
import { authenticate } from "../middleware/authenticate.js";
import { requireBusinessModule } from "../middleware/require-business-module.js";
import { dailyBusinessSummary, expenseReport, profitLossReport, reportsOverview, revenueReport, salesReport } from "../controllers/reports.controller.js";

export const reportsRouter = Router();
reportsRouter.use(authenticate);
reportsRouter.use(requireBusinessModule("reports"));
reportsRouter.get("/overview", reportsOverview);
reportsRouter.get("/revenue", revenueReport);
reportsRouter.get("/sales", salesReport);
reportsRouter.get("/expenses", expenseReport);
reportsRouter.get("/profit-loss", profitLossReport);
reportsRouter.get("/daily-summary", dailyBusinessSummary);
