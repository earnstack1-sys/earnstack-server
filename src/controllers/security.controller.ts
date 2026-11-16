import { randomInt } from "node:crypto";
import type { RequestHandler } from "express";
import { User } from "../models/User.js";

export const generateSupportPin: RequestHandler = async (req, res) => {
  const user = await User.findOne().where("_id").equals(req.auth?.userId);
  if (!user || user.status === "blocked") {
    res.status(404).json({ message: "User not found" });
    return;
  }
  const pin = randomInt(100000, 1_000_000).toString();
  user.securityPin = pin;
  user.securityPinExpires = new Date(Date.now() + 30 * 60_000);
  user.securityPinAttempts = 0;
  user.securityPinLastAttempt = new Date(0);
  await user.save();
  res.json({ success: true, pin, expiresIn: "30 minutes" });
};
