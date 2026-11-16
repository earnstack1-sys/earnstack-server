import { Router } from "express";
import { unsubscribeFromCampaigns } from "../controllers/campaign-management.controller.js";

export const campaignPublicRouter = Router();
campaignPublicRouter.get("/", unsubscribeFromCampaigns);
