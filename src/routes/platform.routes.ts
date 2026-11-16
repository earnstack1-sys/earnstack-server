import { Router } from "express";
import { authenticate } from "../middleware/authenticate.js";
import { calculateWeeklyEarnings, enforcePlatformBlocks, verifyPlatformPayment } from "../controllers/platform.controller.js";

export const platformRouter = Router();
platformRouter.post("/calculate-weekly", calculateWeeklyEarnings);
platformRouter.post("/enforce-block", enforcePlatformBlocks);
platformRouter.post("/paystack", authenticate, verifyPlatformPayment);
