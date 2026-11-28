import { Router } from "express";
import { authenticate } from "../middleware/authenticate.js";
import { requireBusinessModule } from "../middleware/require-business-module.js";
import { lookupProductBarcode } from "../controllers/inventory.controller.js";
import {
  createPOSSale,
  getPOSSale,
  getPOSReceiptSettings,
  listPOSSales,
  updatePOSReceiptSettings,
  voidPOSSale,
} from "../controllers/pos.controller.js";

export const posRouter = Router();
posRouter.use(authenticate, requireBusinessModule("pos"));
posRouter.get("/sales", listPOSSales);
posRouter.post("/barcodes/lookup", lookupProductBarcode);
posRouter.get("/receipt-settings", getPOSReceiptSettings);
posRouter.patch("/receipt-settings", updatePOSReceiptSettings);
posRouter.post("/sales", createPOSSale);
posRouter.get("/sales/:id", getPOSSale);
posRouter.post("/sales/:id/void", voidPOSSale);
