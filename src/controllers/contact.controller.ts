import type { RequestHandler } from "express";
import { z } from "zod";
import { logger } from "../config/logger.js";
import { deliverContactMessage } from "../services/contact.service.js";

const contactSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(254),
  business: z.string().trim().max(160).optional().default(""),
  role: z.string().trim().max(120).optional().default(""),
  message: z.string().trim().min(1).max(10_000),
});

export const createContactMessage: RequestHandler = async (req, res) => {
  const parsed = contactSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Required fields are missing or invalid." });
    return;
  }
  try {
    await deliverContactMessage(parsed.data);
    res.status(200).json({ success: true, message: "Message sent successfully. We’ll get back to you shortly." });
  } catch (error) {
    logger.error({ err: error, requestId: req.requestId }, "Contact message delivery failed");
    res.status(503).json({ success: false, message: "Failed to send message. Please try again later." });
  }
};
