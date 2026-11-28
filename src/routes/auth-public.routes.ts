import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import {
  forgotPassword,
  resendVerificationCode,
  resendVerificationLink,
  resetPassword,
  signup,
  verifyEmailCode,
  verifyEmailLink,
} from "../controllers/auth-public.controller.js";

export const authPublicRouter = Router();
const signupLimit = rateLimit({
  windowMs: 60 * 60_000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many account creation attempts. Please try again later." },
});
const authMutationLimit = rateLimit({
  windowMs: 15 * 60_000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
});

authPublicRouter.post("/signup", signupLimit, authMutationLimit, signup);
authPublicRouter.post("/verify-with-code", authMutationLimit, verifyEmailCode);
authPublicRouter.post("/resend-verification-code", authMutationLimit, resendVerificationCode);
authPublicRouter.post("/resend-verification", authMutationLimit, resendVerificationLink);
authPublicRouter.post("/forgot-password", authMutationLimit, forgotPassword);
authPublicRouter.post("/reset-password", authMutationLimit, resetPassword);
authPublicRouter.get("/verify-email", authMutationLimit, verifyEmailLink);
