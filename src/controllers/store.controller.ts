import { createHash, randomBytes } from "node:crypto";
import type { Request, RequestHandler } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { env } from "../config/env.js";
import { Business, type IBusiness } from "../models/Business.js";
import { Product } from "../models/Product.js";
import { InventoryBalance } from "../models/InventoryBalance.js";
import { InventoryMovement } from "../models/InventoryMovement.js";
import { Warehouse } from "../models/Warehouse.js";
import { Store, type StoreRecord } from "../models/Store.js";
import { StoreDiscount } from "../models/StoreDiscount.js";
import { StoreDiscountRedemption } from "../models/StoreDiscountRedemption.js";
import { StoreOrder, type StoreOrderRecord } from "../models/StoreOrder.js";
import { User, UserRole } from "../models/User.js";
import { ProductCategory } from "../models/ProductCategory.js";
import { ApiError } from "../utils/ApiError.js";
import { sendEmail } from "../services/email.service.js";
import { permanentlyDeleteProduct } from "../services/product-deletion.service.js";
import { logger } from "../config/logger.js";
import { availableStoreSlug, RESERVED_STORE_SLUGS, slugFromBusinessName, validateStoreSlug } from "../services/store-slug.service.js";

const money = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const allowedCurrencies = ["NGN", "USD", "GBP", "EUR", "CAD", "AUD", "GHS", "KES", "ZAR"] as const;
const validStoreAsset = (value: string) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "res.cloudinary.com";
  } catch {
    return false;
  }
};
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
})[character]!);

function storeUrls(slug: string) {
  const origin = new URL(env.CLIENT_APP_URL).origin.replace(/\/$/, "");
  const domain = env.STORE_BASE_DOMAIN;
  return {
    primary: `${origin}/store/${slug}`,
    subdomain: `https://${slug}.${domain}`,
    canonical: `${origin}/store/${slug}`,
  };
}

export async function ensureStoreForBusiness(business: IBusiness) {
  const existing = await Store.findOne({ businessId: business._id });
  if (existing) return { store: existing, slugChanged: false };
  const { slug, changed } = await availableStoreSlug(business.name);
  try {
    const store = await Store.create({
      businessId: business._id,
      displayName: business.name,
      slug,
      contactEmail: business.email,
      phone: business.phone ?? "",
      address: business.address ?? "",
      currency: business.currency ?? "NGN",
      logo: business.logo ?? "",
    });
    return { store, slugChanged: changed };
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const raced = await Store.findOne({ businessId: business._id });
    if (raced) return { store: raced, slugChanged: changed };
    const next = await availableStoreSlug(business.name);
    const store = await Store.create({
      businessId: business._id,
      displayName: business.name,
      slug: next.slug,
      contactEmail: business.email,
      phone: business.phone ?? "",
      address: business.address ?? "",
      currency: business.currency ?? "NGN",
      logo: business.logo ?? "",
    });
    return { store, slugChanged: next.changed };
  }
}

async function adminContext(req: Request) {
  if (!req.auth?.businessId || req.auth.role !== UserRole.BUSINESS_ADMIN)
    throw new ApiError(403, "Business administrator access is required", "BUSINESS_ADMIN_REQUIRED");
  const [business, store] = await Promise.all([
    Business.findOne().where("_id").equals(req.auth.businessId),
    Store.findOne().where("businessId").equals(req.auth.businessId),
  ]);
  if (!business) throw new ApiError(404, "Business not found", "BUSINESS_NOT_FOUND");
  if (!store) throw new ApiError(404, "Store has not been initialized", "STORE_NOT_FOUND");
  return { business, store };
}

async function publicContext(slug: string) {
  if (RESERVED_STORE_SLUGS.has(slug.toLowerCase()))
    throw new ApiError(404, "Store not found", "STORE_NOT_FOUND");
  const store = await Store.findOne({ slug }).lean();
  if (!store) {
    const old = await Store.findOne({ previousSlugs: slug }).select("slug").lean();
    if (old) return { redirect: old.slug } as const;
    throw new ApiError(404, "Store not found", "STORE_NOT_FOUND");
  }
  const business = await Business.findOne().where("_id").equals(store.businessId).select("name status isActive platformBlocked adminSuspendedAt activeModules").lean();
  const modules = new Set([...(business?.activeModules ?? []), "cashback", "invoices"]);
  if (!business || !business.isActive || business.status !== "active" || business.platformBlocked || business.adminSuspendedAt || !modules.has("online_store"))
    throw new ApiError(404, "Store not found", "STORE_NOT_FOUND");
  return { store, business } as const;
}

export const getStore: RequestHandler = async (req, res) => {
  const { business, store } = await adminContext(req);
  const urls = storeUrls(store.slug);
  res.json({
    store,
    urls,
    businessName: business.name,
    slugNotice: store.slug !== slugFromBusinessName(business.name)
      ? "Your store URL differs from your registered business name. You can update it in Store settings."
      : undefined,
  });
};

export const initializeStore: RequestHandler = async (req, res) => {
  if (!req.auth?.businessId || req.auth.role !== UserRole.BUSINESS_ADMIN)
    throw new ApiError(403, "Business administrator access is required", "BUSINESS_ADMIN_REQUIRED");
  const business = await Business.findOne().where("_id").equals(req.auth.businessId);
  if (!business) throw new ApiError(404, "Business not found", "BUSINESS_NOT_FOUND");
  const { store } = await ensureStoreForBusiness(business);
  res.status(200).json({
    store,
    urls: storeUrls(store.slug),
    businessName: business.name,
  });
};

const storeSettingsSchema = z.object({
  displayName: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().max(2000).optional(),
  logo: z.string().url().max(2000).refine(validStoreAsset, "Store logo must be hosted on Cloudinary").or(z.literal("")).optional(),
  contactEmail: z.string().trim().email().max(254).or(z.literal("")).optional(),
  phone: z.string().trim().max(50).optional(),
  address: z.string().trim().max(500).optional(),
  currency: z.enum(allowedCurrencies).optional(),
  announcement: z.string().trim().max(300).optional(),
  status: z.enum(["unpublished", "published", "closed"]).optional(),
  socialLinks: z.object({
    instagram: z.string().url().max(500).or(z.literal("")).optional(),
    facebook: z.string().url().max(500).or(z.literal("")).optional(),
    tiktok: z.string().url().max(500).or(z.literal("")).optional(),
    website: z.string().url().max(500).or(z.literal("")).optional(),
  }).optional(),
  policies: z.object({
    shipping: z.string().trim().max(3000).optional(),
    returns: z.string().trim().max(3000).optional(),
    privacy: z.string().trim().max(3000).optional(),
  }).optional(),
  delivery: z.object({
    pickupEnabled: z.boolean().optional(),
    localDeliveryEnabled: z.boolean().optional(),
    nationwideDeliveryEnabled: z.boolean().optional(),
    localFee: z.number().finite().min(0).optional(),
    nationwideFee: z.number().finite().min(0).optional(),
    freeDeliveryThreshold: z.number().finite().min(0).optional(),
    estimatedDelivery: z.string().trim().max(120).optional(),
    zones: z.array(z.object({ name: z.string().trim().min(1).max(80), fee: z.number().finite().min(0) })).max(50).optional(),
  }).optional(),
});

export const updateStore: RequestHandler = async (req, res) => {
  const { store } = await adminContext(req);
  const parsed = storeSettingsSchema.safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid store settings", "INVALID_STORE_SETTINGS");
  const changes = parsed.data;
  if (changes.status === "published" && !store.displayName.trim())
    throw new ApiError(400, "Add a store name before publishing", "STORE_NAME_REQUIRED");
  if (changes.socialLinks) {
    for (const [key, value] of Object.entries(changes.socialLinks)) {
      if (value && new URL(value).protocol !== "https:")
        throw new ApiError(400, `${key} links must use HTTPS`, "INVALID_STORE_LINK");
    }
  }
  Object.assign(store, changes);
  await store.save();
  res.json({ store, urls: storeUrls(store.slug) });
};

export const updateStoreSlug: RequestHandler = async (req, res) => {
  const { store } = await adminContext(req);
  const parsed = z.object({ slug: z.string().trim().min(1).max(63) }).safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, "A valid store slug is required", "INVALID_STORE_SLUG");
  const slug = validateStoreSlug(parsed.data.slug);
  if (slug === store.slug) {
    res.json({ store, urls: storeUrls(store.slug), changed: false });
    return;
  }
  if (await Store.exists({ $or: [{ slug }, { previousSlugs: slug }] }))
    throw new ApiError(409, "That store URL is already in use", "STORE_SLUG_TAKEN");
  const oldSlug = store.slug;
  store.previousSlugs = [...new Set([...store.previousSlugs, oldSlug])].slice(-20);
  store.slug = slug;
  await store.save();
  res.json({ store, urls: storeUrls(slug), redirectFrom: oldSlug, changed: true });
};

export const listStoreProducts: RequestHandler = async (req, res) => {
  const { store } = await adminContext(req);
  const products = await Product.find({ businessId: store.businessId, status: "active" })
    .select("name sku description image sellingPrice productType variants storefront categoryId updatedAt")
    .sort({ updatedAt: -1 }).limit(200).lean();
  const balances = await InventoryBalance.find({ businessId: store.businessId, productId: { $in: products.map((p) => p._id) } }).lean();
  res.json({
    items: products.map((product) => ({
      ...product,
      stockOnHand: balances.filter((balance) => String(balance.productId) === String(product._id)).reduce((sum, balance) => sum + balance.quantityOnHand, 0),
    })),
  });
};

export const updateStoreProduct: RequestHandler = async (req, res) => {
  const { store } = await adminContext(req);
  const productId = String(req.params.id ?? "");
  if (!mongoose.isValidObjectId(productId)) throw new ApiError(404, "Product not found", "PRODUCT_NOT_FOUND");
  const parsed = z.object({
    published: z.boolean().optional(),
    description: z.string().trim().max(2000).optional(),
    price: z.number().finite().min(0).optional().nullable(),
    featured: z.boolean().optional(),
    trackManualStock: z.boolean().optional(),
    availableQuantity: z.number().finite().min(0).optional().nullable(),
  }).safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, "Invalid storefront product settings", "INVALID_STORE_PRODUCT");
  const product = await Product.findOne({ _id: productId, businessId: store.businessId, status: "active" });
  if (!product) throw new ApiError(404, "Product not found", "PRODUCT_NOT_FOUND");
  if (parsed.data.published) {
    const images = [...(product.storefront?.images ?? []), product.image ?? ""].filter(Boolean);
    if (!images.some(validStoreAsset))
      throw new ApiError(400, "Upload a product image to Cloudinary before publishing it", "STORE_PRODUCT_IMAGE_REQUIRED");
    if (product.sellingPrice <= 0 && parsed.data.price == null && !product.storefront?.price)
      throw new ApiError(400, "Set a price before publishing this product", "STORE_PRODUCT_PRICE_REQUIRED");
  }
  product.storefront = {
    published: parsed.data.published ?? product.storefront?.published ?? false,
    description: parsed.data.description ?? product.storefront?.description ?? "",
    price: parsed.data.price === null ? undefined : parsed.data.price ?? product.storefront?.price,
    featured: parsed.data.featured ?? product.storefront?.featured ?? false,
    trackManualStock: parsed.data.trackManualStock ?? product.storefront?.trackManualStock ?? false,
    availableQuantity: parsed.data.availableQuantity === null ? undefined : parsed.data.availableQuantity ?? product.storefront?.availableQuantity,
    images: product.storefront?.images ?? [],
  };
  await product.save();
  res.json({ product });
};

export const deleteStoreProductPermanently: RequestHandler = async (req, res) => {
  const { store } = await adminContext(req);
  await permanentlyDeleteProduct(String(store.businessId), String(req.params.id ?? ""));
  res.status(204).end();
};

async function uploadProductImageToCloudinary(
  image: Buffer,
  mimeType: string | undefined,
  businessId: string,
  publicIdPrefix: string,
): Promise<string> {
  if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET)
    throw new ApiError(503, "Product image uploads require Cloudinary credentials", "CLOUDINARY_NOT_CONFIGURED");
  if (!mimeType || !["image/jpeg", "image/png", "image/webp"].includes(mimeType))
    throw new ApiError(415, "Choose a JPG, PNG, or WEBP product image", "INVALID_PRODUCT_IMAGE");
  if (!image.length || image.length > 5 * 1024 * 1024)
    throw new ApiError(413, "Product images must be between 1 byte and 5 MB", "PRODUCT_IMAGE_SIZE_INVALID");
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const folder = `product-catalogue/${businessId}`;
  const publicId = `${publicIdPrefix}-${randomBytes(8).toString("hex")}`;
  const transformation = "c_limit,h_1600,w_1600/q_auto/f_auto";
  const params = `folder=${folder}&public_id=${publicId}&timestamp=${timestamp}&transformation=${transformation}`;
  const signature = createHash("sha1").update(`${params}${env.CLOUDINARY_API_SECRET}`).digest("hex");
  const uploadData = new FormData();
  uploadData.append("file", new Blob([new Uint8Array(image)], { type: mimeType }), "product-image");
  uploadData.append("api_key", env.CLOUDINARY_API_KEY);
  uploadData.append("timestamp", timestamp);
  uploadData.append("signature", signature);
  uploadData.append("folder", folder);
  uploadData.append("public_id", publicId);
  uploadData.append("transformation", transformation);
  const response = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(env.CLOUDINARY_CLOUD_NAME)}/image/upload`, {
    method: "POST",
    body: uploadData,
    signal: AbortSignal.timeout(30_000),
  });
  const result = await response.json().catch(() => ({})) as { secure_url?: string; error?: { message?: string } };
  if (!response.ok || !result.secure_url)
    throw new ApiError(502, result.error?.message ?? "Product image upload failed", "CLOUDINARY_UPLOAD_FAILED");
  return result.secure_url;
}

async function saveProductImage(req: Parameters<RequestHandler>[0], res: Parameters<RequestHandler>[1], businessId: string) {
  const productId = String(req.params.id ?? "");
  const product = await Product.findOne({ _id: productId, businessId });
  if (!product) throw new ApiError(404, "Product not found", "PRODUCT_NOT_FOUND");
  const image = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const mimeType = req.header("content-type")?.split(";")[0]?.trim().toLowerCase();
  const imageUrl = await uploadProductImageToCloudinary(image, mimeType, businessId, `product-${product._id}`);
  product.image = imageUrl;
  product.storefront.images = [...new Set([...(product.storefront.images ?? []), imageUrl])].slice(-8);
  await product.save();
  res.status(201).json({ image: imageUrl, product });
}

export const uploadCatalogProductImage: RequestHandler = async (req, res) => {
  if (!req.auth?.businessId) throw new ApiError(403, "A business account is required", "BUSINESS_REQUIRED");
  const image = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const mimeType = req.header("content-type")?.split(";")[0]?.trim().toLowerCase();
  const imageUrl = await uploadProductImageToCloudinary(image, mimeType, req.auth.businessId, "pending-product");
  res.status(201).json({ image: imageUrl });
};

export const uploadStoreProductImage: RequestHandler = async (req, res) => {
  const { store } = await adminContext(req);
  await saveProductImage(req, res, String(store.businessId));
};

export const uploadProductImage: RequestHandler = async (req, res) => {
  if (!req.auth?.businessId) throw new ApiError(403, "A business account is required", "BUSINESS_REQUIRED");
  await saveProductImage(req, res, req.auth.businessId);
};

export const getPublicStore: RequestHandler = async (req, res) => {
  const context = await publicContext(String(req.params.slug ?? "").toLowerCase());
  if ("redirect" in context) {
    if (!context.redirect) throw new ApiError(404, "Store not found", "STORE_NOT_FOUND");
    res.status(308).json({ redirectTo: storeUrls(context.redirect).canonical });
    return;
  }
  const { store, business } = context;
  if (store.status !== "published") {
    res.status(200).json({
      store: { displayName: store.displayName, status: store.status, announcement: store.announcement },
      closedMessage: store.status === "closed" ? "This store is temporarily closed. Please check back soon." : "This store is not currently published.",
      products: [],
    });
    return;
  }
  const products = await Product.find({ businessId: business._id, status: "active", "storefront.published": true })
    .select("name sku image sellingPrice taxRate productType variants storefront categoryId")
    .sort({ "storefront.featured": -1, name: 1 }).limit(200).lean();
  const tracked = products.filter((p) => p.trackInventory);
  const balances = tracked.length
    ? await InventoryBalance.find({ businessId: business._id, productId: { $in: tracked.map((p) => p._id) } }).lean()
    : [];
  res.json({
    store: {
      displayName: store.displayName,
      slug: store.slug,
      description: store.description,
      logo: store.logo,
      contactEmail: store.contactEmail,
      phone: store.phone,
      address: store.address,
      currency: store.currency,
      announcement: store.announcement,
      status: store.status,
      socialLinks: store.socialLinks,
      policies: store.policies,
      delivery: store.delivery,
      businessName: business.name,
    },
    urls: storeUrls(store.slug),
    products: products.map((product) => {
      const variantStock = balances.filter((balance) => String(balance.productId) === String(product._id));
      const available = product.trackInventory
        ? variantStock.reduce((sum, balance) => sum + balance.quantityOnHand, 0)
        : product.storefront.trackManualStock ? product.storefront.availableQuantity ?? 0 : null;
      return {
        id: String(product._id),
        name: product.name,
        sku: product.sku,
        description: product.storefront.description || product.name,
        image: product.storefront.images?.find(validStoreAsset) ?? (validStoreAsset(product.image ?? "") ? product.image : ""),
        price: product.storefront.price ?? product.sellingPrice,
        currency: store.currency,
        taxRate: product.taxRate,
        productType: product.productType,
        featured: product.storefront.featured,
        availableQuantity: available,
        variants: product.variants.filter((variant) => variant.status === "active").map((variant) => ({
          id: String(variant._id),
          name: variant.name,
          sku: variant.sku,
          price: variant.sellingPrice,
          availableQuantity: product.trackInventory
            ? variantStock.filter((balance) => String(balance.variantId ?? "") === String(variant._id)).reduce((sum, balance) => sum + balance.quantityOnHand, 0)
            : null,
        })),
      };
    }),
  });
};

const checkoutSchema = z.object({
  customer: z.object({
    name: z.string().trim().min(1).max(160),
    email: z.string().trim().email().max(254),
    phone: z.string().trim().min(1).max(50),
  }),
  items: z.array(z.object({
    productId: z.string().regex(/^[a-fA-F0-9]{24}$/),
    variantId: z.string().regex(/^[a-fA-F0-9]{24}$/).optional(),
    quantity: z.number().finite().positive().max(1000),
  })).min(1).max(50),
  delivery: z.object({
    method: z.enum(["pickup", "local", "nationwide"]),
    address: z.string().trim().max(500).default(""),
    city: z.string().trim().max(120).default(""),
    state: z.string().trim().max(120).default(""),
    instructions: z.string().trim().max(500).default(""),
  }),
  paymentMethod: z.enum(["cash_on_delivery", "bank_transfer", "pickup"]),
  couponCode: z.string().trim().max(40).optional(),
  customerNote: z.string().trim().max(1000).default(""),
});

async function adjustInventoryForOrder(
  order: StoreOrderRecord,
  business: IBusiness,
  session: mongoose.ClientSession,
  direction: "out" | "in",
) {
  for (const [index, item] of order.items.entries()) {
    if (item.inventoryMode === "none") continue;
    if (item.inventoryMode === "manual") {
      const update = await Product.updateOne(
        {
          _id: item.productId,
          businessId: order.businessId,
          ...(direction === "out" ? { "storefront.availableQuantity": { $gte: item.quantity } } : {}),
        },
        { $inc: { "storefront.availableQuantity": direction === "out" ? -item.quantity : item.quantity } },
        { session },
      );
      if (update.matchedCount !== 1)
        throw new ApiError(409, "An item is no longer available in the requested quantity", "STORE_OUT_OF_STOCK");
      continue;
    }
    if (!item.warehouseId) throw new ApiError(409, "Product inventory is not configured for online sales", "STORE_INVENTORY_NOT_CONFIGURED");
    const balance = await InventoryBalance.findOne({
      businessId: order.businessId,
      productId: item.productId,
      variantId: item.variantId ?? null,
      warehouseId: item.warehouseId,
    }).session(session);
    if (!balance) throw new ApiError(409, "An item is out of stock", "STORE_OUT_OF_STOCK");
    if (direction === "out" && balance.quantityOnHand < item.quantity)
      throw new ApiError(409, "An item is no longer available in the requested quantity", "STORE_OUT_OF_STOCK");
    const quantityBefore = balance.quantityOnHand;
    const quantityAfter = direction === "out" ? quantityBefore - item.quantity : quantityBefore + item.quantity;
    const valueChange = money(item.unitCost * item.quantity);
    const update = await InventoryBalance.updateOne(
      {
        _id: balance._id,
        version: balance.version,
        ...(direction === "out" ? { quantityOnHand: { $gte: item.quantity } } : {}),
      },
      {
        $inc: {
          quantityOnHand: direction === "out" ? -item.quantity : item.quantity,
          inventoryValue: direction === "out" ? -valueChange : valueChange,
          version: 1,
        },
        $push: {
          operationJournal: {
            operationId: `store-order:${order._id}:${index}:${direction}`,
            quantityBefore,
            quantityAfter,
            unitCost: item.unitCost,
            totalValue: valueChange,
            negativeStockOverride: false,
            createdAt: new Date(),
          },
        },
      },
      { session },
    );
    if (update.matchedCount !== 1)
      throw new ApiError(409, "Stock changed during checkout. Please try again.", "STORE_STOCK_CHANGED");
    const idempotencyHash = hash(`store-order:${order._id}:${index}:${direction}`);
    await InventoryMovement.create([{
      businessId: order.businessId,
      productId: item.productId,
      ...(item.variantId ? { variantId: item.variantId } : {}),
      warehouseId: item.warehouseId,
      movementReference: `${order.orderNumber}-${index + 1}-${direction}`,
      movementType: direction === "out" ? "sale" : "customer_return",
      quantityChange: direction === "out" ? -item.quantity : item.quantity,
      quantityBefore,
      quantityAfter,
      unitCost: item.unitCost,
      totalValue: valueChange,
      negativeStockOverride: false,
      reason: direction === "out" ? "Online store order" : "Cancelled online store order",
      reference: order.orderNumber,
      idempotencyHash,
      requestHash: idempotencyHash,
      operationStatus: "posted",
      createdBy: business.ownerId,
    }], { session });
  }
}

export const createPublicOrder: RequestHandler = async (req, res) => {
  const key = req.header("Idempotency-Key")?.trim();
  if (!key || key.length < 16 || key.length > 200)
    throw new ApiError(400, "A valid Idempotency-Key header is required", "INVALID_IDEMPOTENCY_KEY");
  const parsed = checkoutSchema.safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid checkout", "INVALID_CHECKOUT");
  const context = await publicContext(String(req.params.slug ?? "").toLowerCase());
  if ("redirect" in context) {
    if (!context.redirect) throw new ApiError(404, "Store not found", "STORE_NOT_FOUND");
    res.status(308).json({ redirectTo: storeUrls(context.redirect).canonical });
    return;
  }
  const { store, business } = context;
  if (store.status !== "published") throw new ApiError(409, "This store is not accepting orders", "STORE_NOT_ACCEPTING_ORDERS");
  const idempotencyHash = hash(`${store.businessId}:${key}`);
  const requestHash = hash(JSON.stringify(parsed.data));
  const existing = await StoreOrder.findOne({ businessId: store.businessId, idempotencyHash }).select("+idempotencyHash +requestHash");
  if (existing) {
    if (existing.requestHash !== requestHash)
      throw new ApiError(409, "This checkout key was already used for a different order", "IDEMPOTENCY_KEY_REUSED");
    res.status(200).json({ order: existing, duplicate: true });
    return;
  }
  const ids = [...new Set(parsed.data.items.map((item) => item.productId))];
  const products = await Product.find({
    businessId: store.businessId,
    _id: { $in: ids },
    status: "active",
    "storefront.published": true,
  });
  if (products.length !== ids.length) throw new ApiError(400, "One or more products are no longer available", "STORE_PRODUCT_UNAVAILABLE");
  const activeModules = new Set([...(business.activeModules ?? []), "cashback", "invoices"]);
  const inventoryActive = activeModules.has("inventory");
  const items: StoreOrderRecord["items"] = parsed.data.items.map((line) => {
    const product = products.find((item) => String(item._id) === line.productId);
    if (!product) throw new ApiError(400, "Product not found", "STORE_PRODUCT_UNAVAILABLE");
    const activeVariants = product.variants.filter((variant) => variant.status === "active");
    const variant = line.variantId ? activeVariants.find((item) => String(item._id) === line.variantId) : undefined;
    if (line.variantId && !variant) throw new ApiError(400, "Selected product option is unavailable", "STORE_VARIANT_UNAVAILABLE");
    if (activeVariants.length && !variant) throw new ApiError(400, `Select an option for ${product.name}`, "STORE_VARIANT_REQUIRED");
    const unitPrice = product.storefront.price ?? variant?.sellingPrice ?? product.sellingPrice;
    const lineSubtotal = money(unitPrice * line.quantity);
    const availableQuantity = inventoryActive && product.trackInventory ? undefined
      : product.storefront.trackManualStock ? product.storefront.availableQuantity : undefined;
    const inventoryMode: StoreOrderRecord["items"][number]["inventoryMode"] = inventoryActive && product.trackInventory ? "inventory"
      : product.storefront.trackManualStock ? "manual" : "none";
    if (inventoryMode === "manual" && (availableQuantity === undefined || availableQuantity < line.quantity))
      throw new ApiError(409, `${product.name} is out of stock`, "STORE_OUT_OF_STOCK");
    const warehouseId = inventoryMode === "inventory"
      ? product.defaultWarehouseId ?? undefined
      : undefined;
    return {
      productId: product._id,
      ...(variant ? { variantId: variant._id } : {}),
      name: variant ? `${product.name} — ${variant.name}` : product.name,
      sku: variant?.sku ?? product.sku,
      image: product.storefront.images?.find(validStoreAsset) ?? (validStoreAsset(product.image ?? "") ? product.image! : ""),
      quantity: line.quantity,
      unitPrice,
      taxRate: product.taxRate,
      lineTotal: lineSubtotal,
      inventoryMode,
      ...(warehouseId ? { warehouseId } : {}),
      unitCost: variant?.costPrice ?? product.costPrice,
    };
  });
  const subtotal = money(items.reduce((sum, item) => sum + item.lineTotal, 0));
  let discountTotal = 0;
  let deliveryFee = parsed.data.delivery.method === "pickup" ? 0
    : parsed.data.delivery.method === "local" ? store.delivery.localFee
      : store.delivery.nationwideFee;
  if (parsed.data.delivery.method === "pickup" && !store.delivery.pickupEnabled)
    throw new ApiError(400, "Pickup is not available", "DELIVERY_METHOD_UNAVAILABLE");
  if (parsed.data.delivery.method === "local" && !store.delivery.localDeliveryEnabled)
    throw new ApiError(400, "Local delivery is not available", "DELIVERY_METHOD_UNAVAILABLE");
  if (parsed.data.delivery.method === "nationwide" && !store.delivery.nationwideDeliveryEnabled)
    throw new ApiError(400, "Nationwide delivery is not available", "DELIVERY_METHOD_UNAVAILABLE");
  if (store.delivery.freeDeliveryThreshold !== undefined && subtotal >= store.delivery.freeDeliveryThreshold)
    deliveryFee = 0;
  const normalizedEmail = parsed.data.customer.email.toLowerCase();
  let coupon: Awaited<ReturnType<typeof StoreDiscount.findOne>> | null = null;
  const couponCode = parsed.data.couponCode?.toUpperCase();
  let couponUsageIndex: number | undefined;
  if (couponCode) {
    coupon = await StoreDiscount.findOne({ businessId: store.businessId, code: couponCode, active: true });
    const now = new Date();
    if (!coupon || (coupon.startsAt && coupon.startsAt > now) || (coupon.expiresAt && coupon.expiresAt < now))
      throw new ApiError(400, "This discount code is invalid or expired", "INVALID_COUPON");
    if (coupon.usageLimit !== undefined && coupon.usedCount >= coupon.usageLimit)
      throw new ApiError(409, "This discount code has reached its usage limit", "COUPON_EXHAUSTED");
    if (subtotal < coupon.minimumPurchase)
      throw new ApiError(400, `This code requires a minimum purchase of ${coupon.minimumPurchase}`, "COUPON_MINIMUM_NOT_MET");
    if (coupon.eligibleCategoryIds.length) {
      const categories = await ProductCategory.countDocuments({
        businessId: store.businessId,
        _id: { $in: coupon.eligibleCategoryIds },
      });
      if (categories !== new Set(coupon.eligibleCategoryIds.map(String)).size)
        throw new ApiError(400, "One or more discount categories do not belong to this business", "INVALID_DISCOUNT_CATEGORIES");
    }
    const eligible = items.filter((item) => {
      const product = products.find((p) => String(p._id) === String(item.productId))!;
      return (!coupon!.eligibleProductIds.length || coupon!.eligibleProductIds.some((id) => String(id) === String(item.productId)))
        && (!coupon!.eligibleCategoryIds.length || coupon!.eligibleCategoryIds.some((id) => String(id) === String(product.categoryId)));
    });
    if ((coupon.eligibleProductIds.length || coupon.eligibleCategoryIds.length) && !eligible.length)
      throw new ApiError(400, "This code does not apply to the selected products", "COUPON_NOT_APPLICABLE");
    const eligibleSubtotal = eligible.reduce((sum, item) => sum + item.lineTotal, 0);
    if (coupon.kind === "percent") discountTotal = money(Math.min(eligibleSubtotal, eligibleSubtotal * coupon.value / 100));
    if (coupon.kind === "fixed") discountTotal = money(Math.min(eligibleSubtotal, coupon.value));
    if (coupon.kind === "free_delivery") deliveryFee = 0;
    if (coupon.perCustomerLimit > 0) {
      const customerEmailHash = hash(normalizedEmail);
      const priorUsage = await StoreDiscountRedemption.countDocuments({
        discountId: coupon._id,
        customerEmailHash,
      });
      if (priorUsage >= coupon.perCustomerLimit)
        throw new ApiError(409, "This discount code has already been used the allowed number of times", "COUPON_CUSTOMER_LIMIT");
      couponUsageIndex = priorUsage + 1;
    }
  }
  const taxableBase = Math.max(0, subtotal - discountTotal);
  const taxTotal = money(items.reduce((sum, item) => sum + item.lineTotal * item.taxRate / 100, 0) * (subtotal > 0 ? taxableBase / subtotal : 1));
  const total = money(taxableBase + deliveryFee + taxTotal);
  const matchedCustomer = await User.findOne()
    .where("businessId").equals(store.businessId)
    .where("role").equals(UserRole.CUSTOMER)
    .where("email").equals(normalizedEmail)
    .where("isVerified").equals(true)
    .select("_id");
  const orderObjectId = new mongoose.Types.ObjectId();
  const orderNumber = `ES-${new Date().toISOString().slice(2, 10).replace(/-/g, "")}-${orderObjectId.toString().slice(-6).toUpperCase()}`;
  const session = await mongoose.startSession();
  let order: StoreOrderRecord | undefined;
  try {
    await session.withTransaction(async () => {
      const created = await StoreOrder.create([{
        _id: orderObjectId,
        businessId: store.businessId,
        storeId: store._id,
        ...(matchedCustomer ? { customerId: matchedCustomer._id } : {}),
        orderNumber,
        paymentMethod: parsed.data.paymentMethod,
        currency: store.currency,
        customer: { ...parsed.data.customer, email: normalizedEmail },
        delivery: parsed.data.delivery,
        items,
        subtotal,
        discountTotal,
        deliveryFee,
        taxTotal,
        total,
        ...(couponCode ? { couponCode } : {}),
        customerNote: parsed.data.customerNote,
        inventoryDeducted: items.some((item) => item.inventoryMode !== "none"),
        idempotencyHash,
        requestHash,
      } as StoreOrderRecord], { session });
      order = created[0] as unknown as StoreOrderRecord;
      await adjustInventoryForOrder(order, business, session, "out");
      if (coupon) {
        const couponUpdate = await StoreDiscount.updateOne(
          {
            _id: coupon._id,
            businessId: store.businessId,
            active: true,
            ...(coupon.usageLimit !== undefined ? { usedCount: { $lt: coupon.usageLimit } } : {}),
          },
          { $inc: { usedCount: 1 } },
          { session },
        );
        if (couponUpdate.matchedCount !== 1)
          throw new ApiError(409, "This discount code has just reached its usage limit", "COUPON_EXHAUSTED");
        if (couponUsageIndex !== undefined) {
          await StoreDiscountRedemption.create([{
            businessId: store.businessId,
            discountId: coupon._id,
            orderId: order._id,
            customerEmailHash: hash(normalizedEmail),
            usageIndex: couponUsageIndex,
          }], { session });
        }
      }
    });
  } catch (error) {
    if ((error as { code?: number }).code === 11000 && "keyPattern" in (error as object)) {
      const keyPattern = (error as { keyPattern?: Record<string, unknown> }).keyPattern;
      if (keyPattern?.discountId || keyPattern?.customerEmailHash)
        throw new ApiError(409, "This discount code has already been used the allowed number of times", "COUPON_CUSTOMER_LIMIT");
    }
    if ((error as { code?: number }).code === 11000) {
      const duplicate = await StoreOrder.findOne({ businessId: store.businessId, idempotencyHash }).select("+requestHash");
      if (duplicate?.requestHash === requestHash) {
        res.status(200).json({ order: duplicate, duplicate: true });
        return;
      }
    }
    throw error;
  } finally {
    await session.endSession();
  }
  if (!order) throw new ApiError(500, "Order was not created", "STORE_ORDER_CREATE_FAILED");
  const notificationEmail = store.contactEmail || business.email;
  const orderItems = order.items
    .map((item) => `<li>${escapeHtml(item.name)} × ${item.quantity}</li>`)
    .join("");
  void sendEmail({
    to: notificationEmail,
    subject: `New online store order ${order.orderNumber}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto"><h2>New order received</h2><p>Your store <strong>${escapeHtml(store.displayName)}</strong> received order <strong>${escapeHtml(order.orderNumber)}</strong>.</p><p><strong>Customer:</strong> ${escapeHtml(order.customer.name)}<br><strong>Email:</strong> ${escapeHtml(order.customer.email)}<br><strong>Phone:</strong> ${escapeHtml(order.customer.phone)}</p><p><strong>Total:</strong> ${escapeHtml(order.currency)} ${order.total.toLocaleString()}<br><strong>Payment:</strong> ${escapeHtml(order.paymentMethod.replaceAll("_", " "))}</p><ul>${orderItems}</ul><p><a href="${new URL("/dashboard/store/orders", env.CLIENT_APP_URL).toString()}">Open store orders</a></p></div>`,
  }).catch((error: unknown) => {
    logger.error({ err: error, businessId: String(store.businessId), orderId: String(order?._id) }, "New store order notification email failed");
  });
  res.status(201).json({ order: await StoreOrder.findById(order._id).select("-idempotencyHash -requestHash").lean() });
};

export const listStoreOrders: RequestHandler = async (req, res) => {
  const { store } = await adminContext(req);
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
  const filter: Record<string, unknown> = { businessId: store.businessId };
  if (typeof req.query.status === "string" && ["pending", "confirmed", "processing", "ready_for_pickup", "shipped", "completed", "cancelled", "refunded"].includes(req.query.status))
    filter.status = req.query.status;
  const [items, total] = await Promise.all([
    StoreOrder.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    StoreOrder.countDocuments(filter),
  ]);
  res.json({ items, page, limit, total, pages: Math.ceil(total / limit) });
};

export const getStoreOrder: RequestHandler = async (req, res) => {
  const { store } = await adminContext(req);
  const orderId = String(req.params.id ?? "");
  if (!mongoose.isValidObjectId(orderId)) throw new ApiError(404, "Order not found", "STORE_ORDER_NOT_FOUND");
  const order = await StoreOrder.findOne({ _id: orderId, businessId: store.businessId }).lean();
  if (!order) throw new ApiError(404, "Order not found", "STORE_ORDER_NOT_FOUND");
  res.json({ order });
};

const statusTransitions: Record<string, string[]> = {
  pending: ["confirmed", "cancelled"],
  confirmed: ["processing", "ready_for_pickup", "shipped", "cancelled"],
  processing: ["ready_for_pickup", "shipped", "completed", "cancelled"],
  ready_for_pickup: ["completed", "cancelled"],
  shipped: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
  refunded: [],
};

export const updateStoreOrder: RequestHandler = async (req, res) => {
  const { business, store } = await adminContext(req);
  const orderId = String(req.params.id ?? "");
  if (!mongoose.isValidObjectId(orderId)) throw new ApiError(404, "Order not found", "STORE_ORDER_NOT_FOUND");
  const parsed = z.object({
    status: z.enum(["pending", "confirmed", "processing", "ready_for_pickup", "shipped", "completed", "cancelled", "refunded"]),
    cancellationReason: z.string().trim().max(300).optional(),
  }).safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, "Invalid order status", "INVALID_ORDER_STATUS");
  const session = await mongoose.startSession();
  let updated: StoreOrderRecord | undefined;
  try {
    await session.withTransaction(async () => {
      const order = await StoreOrder.findOne({ _id: orderId, businessId: store.businessId }).session(session);
      if (!order) throw new ApiError(404, "Order not found", "STORE_ORDER_NOT_FOUND");
      if (order.status === parsed.data.status) { updated = order.toObject() as StoreOrderRecord; return; }
      if (!statusTransitions[order.status]?.includes(parsed.data.status))
        throw new ApiError(409, `Cannot move an order from ${order.status} to ${parsed.data.status}`, "INVALID_ORDER_TRANSITION");
      if (parsed.data.status === "cancelled" && order.inventoryDeducted && !order.inventoryRestocked) {
        await adjustInventoryForOrder(order, business, session, "in");
        order.inventoryRestocked = true;
      }
      if (parsed.data.status === "refunded" && order.paymentStatus !== "paid")
        throw new ApiError(409, "Only paid orders can be marked refunded", "ORDER_NOT_PAID");
      order.status = parsed.data.status;
      if (parsed.data.status === "cancelled") order.cancellationReason = parsed.data.cancellationReason ?? "";
      if (parsed.data.status === "refunded") order.paymentStatus = "refunded";
      await order.save({ session });
      updated = order.toObject() as StoreOrderRecord;
    });
  } finally {
    await session.endSession();
  }
  res.json({ order: updated });
};

export const listStoreDiscounts: RequestHandler = async (req, res) => {
  const { store } = await adminContext(req);
  res.json({ items: await StoreDiscount.find({ businessId: store.businessId }).sort({ createdAt: -1 }).lean() });
};

export const createStoreDiscount: RequestHandler = async (req, res) => {
  const { store } = await adminContext(req);
  const parsed = z.object({
    code: z.string().trim().min(3).max(40).regex(/^[A-Za-z0-9-]+$/),
    kind: z.enum(["percent", "fixed", "free_delivery"]),
    value: z.number().finite().min(0).optional().default(0),
    minimumPurchase: z.number().finite().min(0).optional().default(0),
    usageLimit: z.number().int().positive().optional(),
    perCustomerLimit: z.number().int().positive().max(100).optional().default(1),
    startsAt: z.coerce.date().optional(),
    expiresAt: z.coerce.date().optional(),
    eligibleProductIds: z.array(z.string().regex(/^[a-fA-F0-9]{24}$/)).max(100).optional().default([]),
    eligibleCategoryIds: z.array(z.string().regex(/^[a-fA-F0-9]{24}$/)).max(100).optional().default([]),
    active: z.boolean().optional().default(true),
  }).safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid discount", "INVALID_STORE_DISCOUNT");
  if (parsed.data.kind === "percent" && parsed.data.value > 100)
    throw new ApiError(400, "Percentage discounts cannot exceed 100%", "INVALID_DISCOUNT_VALUE");
  if (parsed.data.kind === "free_delivery" && parsed.data.value !== 0)
    throw new ApiError(400, "Free-delivery codes do not have a discount value", "INVALID_DISCOUNT_VALUE");
  if (parsed.data.startsAt && parsed.data.expiresAt && parsed.data.startsAt >= parsed.data.expiresAt)
    throw new ApiError(400, "The expiry must be after the start date", "INVALID_DISCOUNT_DATES");
  const eligibleProductIds = parsed.data.eligibleProductIds;
  if (eligibleProductIds.length) {
    const count = await Product.countDocuments({ businessId: store.businessId, _id: { $in: eligibleProductIds } });
    if (count !== new Set(eligibleProductIds).size) throw new ApiError(400, "One or more eligible products do not belong to this business", "INVALID_DISCOUNT_PRODUCTS");
  }
  try {
    const discount = await StoreDiscount.create({
      ...parsed.data,
      code: parsed.data.code.toUpperCase(),
      businessId: store.businessId,
      eligibleProductIds,
    });
    res.status(201).json({ discount });
  } catch (error) {
    if ((error as { code?: number }).code === 11000)
      throw new ApiError(409, "That discount code already exists", "DUPLICATE_DISCOUNT_CODE");
    throw error;
  }
};

export const deleteStoreDiscount: RequestHandler = async (req, res) => {
  const { store } = await adminContext(req);
  const result = await StoreDiscount.updateOne(
    { _id: req.params.id, businessId: store.businessId },
    { $set: { active: false } },
  );
  if (result.matchedCount !== 1) throw new ApiError(404, "Discount not found", "STORE_DISCOUNT_NOT_FOUND");
  res.json({ deactivated: true });
};

export const getStoreAnalytics: RequestHandler = async (req, res) => {
  const { store } = await adminContext(req);
  const start = typeof req.query.start === "string" ? new Date(req.query.start) : new Date(Date.now() - 30 * 86400000);
  const end = typeof req.query.end === "string" ? new Date(req.query.end) : new Date();
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end)
    throw new ApiError(400, "Choose a valid date range", "INVALID_DATE_RANGE");
  const filter = { businessId: store.businessId, createdAt: { $gte: start, $lte: end } };
  const [orders, totalOrders, products] = await Promise.all([
    StoreOrder.find(filter).select("status total items couponCode customer.email createdAt").lean(),
    StoreOrder.countDocuments(filter),
    Product.countDocuments({ businessId: store.businessId, status: "active", "storefront.published": true }),
  ]);
  const completed = orders.filter((order) => order.status === "completed");
  const productSales = new Map<string, { name: string; quantity: number; total: number }>();
  for (const order of orders) {
    if (order.status === "cancelled") continue;
    for (const item of order.items) {
      const current = productSales.get(String(item.productId)) ?? { name: item.name, quantity: 0, total: 0 };
      current.quantity += item.quantity;
      current.total += item.lineTotal;
      productSales.set(String(item.productId), current);
    }
  }
  const customers = new Set(orders.map((order) => order.customer.email.toLowerCase()));
  const repeatCustomers = [...new Set(orders.map((order) => order.customer.email.toLowerCase()))]
    .filter((email) => orders.filter((order) => order.customer.email.toLowerCase() === email && order.status !== "cancelled").length > 1).length;
  res.json({
    period: { start: start.toISOString(), end: end.toISOString() },
    totals: {
      orders: totalOrders,
      sales: money(completed.reduce((sum, order) => sum + order.total, 0)),
      averageOrderValue: completed.length ? money(completed.reduce((sum, order) => sum + order.total, 0) / completed.length) : 0,
      completed: orders.filter((order) => order.status === "completed").length,
      pending: orders.filter((order) => ["pending", "confirmed", "processing"].includes(order.status)).length,
      cancelled: orders.filter((order) => order.status === "cancelled").length,
      repeatCustomers,
      uniqueCustomers: customers.size,
      publishedProducts: products,
      couponOrders: orders.filter((order) => order.couponCode).length,
    },
    bestSellers: [...productSales.values()].sort((a, b) => b.quantity - a.quantity).slice(0, 10),
    dailySales: Object.entries(completed.reduce<Record<string, number>>((days, order) => {
      const day = new Date(order.createdAt).toISOString().slice(0, 10);
      days[day] = money((days[day] ?? 0) + order.total);
      return days;
    }, {})).map(([date, total]) => ({ date, total })).sort((a, b) => a.date.localeCompare(b.date)),
  });
};
