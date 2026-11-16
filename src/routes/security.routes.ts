import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { generateSupportPin } from "../controllers/security.controller.js";
import { authenticate } from "../middleware/authenticate.js";

export const securityRouter = Router();
securityRouter.post(
  "/generate-pin",
  authenticate,
  rateLimit({ windowMs: 60_000, limit: 5, standardHeaders: "draft-7", legacyHeaders: false }),
  generateSupportPin,
);
