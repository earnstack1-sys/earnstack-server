import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { createContactMessage } from "../controllers/contact.controller.js";

export const contactRouter = Router();
contactRouter.post(
  "/contact",
  rateLimit({ windowMs: 15 * 60_000, limit: 5, standardHeaders: "draft-7", legacyHeaders: false }),
  createContactMessage,
);
