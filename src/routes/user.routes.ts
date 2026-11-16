import { Router } from "express";
import { deleteBusinessAccount, getBusinessProfile, updateBusinessProfile } from "../controllers/user.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { uploadBusinessLogo } from "../controllers/upload.controller.js";

export const userRouter = Router();
userRouter.use(authenticate);
userRouter.get("/me", getBusinessProfile);
userRouter.put("/me", updateBusinessProfile);
userRouter.delete("/me", deleteBusinessAccount);
userRouter.post("/upload-logo", uploadBusinessLogo);
