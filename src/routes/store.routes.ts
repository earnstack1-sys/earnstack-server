import express, { Router, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import {
  createPublicOrder,
  createStoreDiscount,
  deleteStoreDiscount,
  deleteStoreProductPermanently,
  getPublicStore,
  getStore,
  initializeStore,
  getStoreAnalytics,
  getStoreOrder,
  listStoreDiscounts,
  listStoreOrders,
  listStoreProducts,
  updateStore,
  updateStoreOrder,
  updateStoreProduct,
  updateStoreSlug,
  uploadCatalogProductImage,
  uploadProductImage,
  uploadStoreProductImage,
} from "../controllers/store.controller.js";
import {
  archiveProduct,
  createCategory,
  createProduct,
  deleteProductPermanently,
  deleteCategory,
  getProduct,
  listCategories,
  listProducts,
  updateCategory,
  updateProduct,
} from "../controllers/inventory.controller.js";
import { Business } from "../models/Business.js";
import { authenticate } from "../middleware/authenticate.js";
import { requireBusinessModule } from "../middleware/require-business-module.js";

export const storeRouter = Router();
storeRouter.use(authenticate, requireBusinessModule("online_store"));
storeRouter.post("/initialize", initializeStore);
storeRouter.get("/", getStore);
storeRouter.patch("/", updateStore);
storeRouter.patch("/slug", updateStoreSlug);
storeRouter.get("/products", listStoreProducts);
storeRouter.patch("/products/:id", updateStoreProduct);
storeRouter.delete("/products/:id", deleteStoreProductPermanently);
storeRouter.post(
  "/products/:id/image",
  express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: "5mb" }),
  uploadStoreProductImage,
);
storeRouter.get("/orders", listStoreOrders);
storeRouter.get("/orders/:id", getStoreOrder);
storeRouter.patch("/orders/:id", updateStoreOrder);
storeRouter.get("/discounts", listStoreDiscounts);
storeRouter.post("/discounts", createStoreDiscount);
storeRouter.delete("/discounts/:id", deleteStoreDiscount);
storeRouter.get("/analytics", getStoreAnalytics);

const checkoutLimit = rateLimit({
  windowMs: 60_000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
});
export const publicStoreRouter = Router();
publicStoreRouter.get("/:slug", getPublicStore);
publicStoreRouter.post("/:slug/orders", checkoutLimit, createPublicOrder);

export const productsRouter = Router();
productsRouter.use(authenticate, requireBusinessModule("products"));
const setCatalogueDefaults: RequestHandler = async (req, _res, next) => {
  const business = req.auth?.businessId
    ? await Business.findOne().where("_id").equals(req.auth.businessId).select("activeModules").lean()
    : null;
  const inventoryEnabled = business?.activeModules?.includes("inventory") ?? false;
  if (req.body && typeof req.body === "object" && !Array.isArray(req.body)) {
    if (!inventoryEnabled || req.body.trackInventory === undefined)
      req.body.trackInventory = inventoryEnabled && req.body.trackInventory === true;
  }
  next();
};
productsRouter.get("/", listProducts);
productsRouter.get("/categories", listCategories);
productsRouter.post("/categories", createCategory);
productsRouter.patch("/categories/:id", updateCategory);
productsRouter.delete("/categories/:id", deleteCategory);
const catalogueImageUploadLimit = rateLimit({
  windowMs: 60_000,
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
});
productsRouter.post(
  "/image-upload",
  catalogueImageUploadLimit,
  express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: "5mb" }),
  uploadCatalogProductImage,
);
productsRouter.post("/", setCatalogueDefaults, createProduct);
productsRouter.post(
  "/:id/image",
  express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: "5mb" }),
  uploadProductImage,
);
productsRouter.get("/:id", getProduct);
productsRouter.patch("/:id", setCatalogueDefaults, updateProduct);
productsRouter.delete("/:id", archiveProduct);
productsRouter.delete("/:id/permanent", deleteProductPermanently);
