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

export const authRouter = Router();
const loginLimit = rateLimit({ windowMs: 15 * 60_000, limit: 8, standardHeaders: "draft-7", legacyHeaders: false });
const refreshLimit = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false });

authRouter.post("/login", loginLimit, login);
authRouter.post("/cancel-account-deletion", loginLimit, cancelAccountDeletion);
authRouter.post("/staff-login", loginLimit, staffLogin);
authRouter.post("/support-pin", loginLimit, supportPinLogin);
authRouter.post("/refresh", refreshLimit, refreshSession);
authRouter.post("/logout", logout);
authRouter.get("/session", authenticate, getAuthSession);
authRouter.post("/change-password", authenticate, loginLimit, changePassword);
