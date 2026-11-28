import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import {
  changePassword,
  cancelAccountDeletion,
  getAuthSession,
  login,
  logout,
  refreshSession,
  staffLogin,
  supportPinLogin,
} from "../controllers/auth.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { exchangeGoogleHandoff, googleCallback, startGoogleLink, startGoogleSignIn } from "../controllers/google-auth.controller.js";

export const authRouter = Router();
const loginLimit = rateLimit({ windowMs: 15 * 60_000, limit: 8, standardHeaders: "draft-7", legacyHeaders: false });
const credentialLoginLimit = rateLimit({
  windowMs: 15 * 60_000,
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: (req, res) => {
    const resetTime = (req as typeof req & { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
    const retryAfterSeconds = Math.max(1, Math.ceil(((resetTime?.getTime() ?? Date.now() + 15 * 60_000) - Date.now()) / 1000));
    const message = "There have been too many sign-in requests from this connection. Please wait before trying again.";
    res.setHeader("Retry-After", String(retryAfterSeconds));
    res.status(429).json({ error: { code: "LOGIN_RATE_LIMITED", message, retryAfterSeconds }, message, retryAfterSeconds });
  },
});
const refreshLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false });

authRouter.post("/login", credentialLoginLimit, login);
authRouter.post("/cancel-account-deletion", loginLimit, cancelAccountDeletion);
authRouter.post("/staff-login", loginLimit, staffLogin);
authRouter.post("/support-pin", loginLimit, supportPinLogin);
authRouter.post("/refresh", refreshLimit, refreshSession);
authRouter.post("/logout", logout);
authRouter.get("/session", authenticate, getAuthSession);
authRouter.post("/change-password", authenticate, loginLimit, changePassword);
authRouter.post("/google/start", loginLimit, startGoogleSignIn);
authRouter.get("/google/callback", loginLimit, googleCallback);
authRouter.post("/google/exchange", loginLimit, exchangeGoogleHandoff);
authRouter.post("/google/link/start", authenticate, loginLimit, startGoogleLink);
