import type { Request, RequestHandler } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { Business } from "../models/Business.js";
import { Product } from "../models/Product.js";
import { InventoryBalance } from "../models/InventoryBalance.js";
import { User, UserRole } from "../models/User.js";
import { ApiError } from "../utils/ApiError.js";

const pageSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().max(100).optional(),
  sort: z.enum(["name", "createdAt", "updatedAt"]).default("updatedAt"),
  order: z.enum(["asc", "desc"]).default("desc"),
  productId: z.string().regex(/^[a-fA-F0-9]{24}$/).optional(),
});

function context(req: Request) {
  if (!req.developerApi) throw new ApiError(401, "A valid EarnStack API key is required", "INVALID_API_KEY");
  return req.developerApi;
}

function safeSearch(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function invalidQuery(error: z.ZodError): never {
  throw new ApiError(400, error.issues[0]?.message ?? "Invalid query parameters", "INVALID_QUERY");
}

export const getPublicBusiness: RequestHandler = async (req, res) => {
  const { businessId } = context(req);
  const business = await Business.findOne().where("_id").equals(businessId)
    .select("name businessCategory currency website city state")
    .lean();
  if (!business) throw new ApiError(404, "Business not found", "BUSINESS_NOT_FOUND");
  res.json({
    success: true,
    data: {
      id: business._id,
      name: business.name,
      category: business.businessCategory,
      currency: business.currency,
      website: business.website,
      location: { city: business.city, state: business.state },
    },
  });
};

export const listPublicProducts: RequestHandler = async (req, res) => {
  const { businessId } = context(req);
  const parsed = pageSchema.safeParse(req.query);
  if (!parsed.success) invalidQuery(parsed.error);
  const { page, limit, q, sort, order } = parsed.data;
  const expression = q ? new RegExp(safeSearch(q), "i") : undefined;
  const filter = {
    businessId,
    status: "active" as const,
    ...(expression ? { $or: [{ name: expression }, { sku: expression }, { description: expression }] } : {}),
  };
  const [products, total] = await Promise.all([
    Product.find(filter)
      .select("name description sku barcode categoryId subcategory brand productType tags image storefront sellingPrice unitOfMeasurement variants status createdAt updatedAt")
      .sort({ [sort]: order === "asc" ? 1 : -1, _id: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Product.countDocuments(filter),
  ]);
  res.json({
    success: true,
    data: products.map((product) => ({
      id: product._id,
      name: product.name,
      description: product.storefront?.description || product.description || "",
      sku: product.sku,
      categoryId: product.categoryId,
      subcategory: product.subcategory,
      brand: product.brand,
      productType: product.productType,
      tags: product.tags,
      image: product.storefront?.images?.[0] ?? product.image ?? "",
      images: product.storefront?.images ?? [],
      price: product.storefront?.price ?? product.sellingPrice,
      unit: product.unitOfMeasurement,
      variants: product.variants.filter((variant) => variant.status === "active").map((variant) => ({
        id: variant._id,
        name: variant.name,
        sku: variant.sku,
        attributes: variant.attributes,
        price: variant.sellingPrice,
      })),
      storePublished: product.storefront?.published ?? false,
      updatedAt: product.updatedAt,
    })),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  });
};

export const getPublicProduct: RequestHandler = async (req, res) => {
  const { businessId } = context(req);
  if (!mongoose.isValidObjectId(req.params.id)) throw new ApiError(404, "Product not found", "PRODUCT_NOT_FOUND");
  const product = await Product.findOne({ _id: req.params.id, businessId, status: "active" })
    .select("name description sku barcode categoryId subcategory brand productType tags image storefront sellingPrice unitOfMeasurement variants updatedAt")
    .lean();
  if (!product) throw new ApiError(404, "Product not found", "PRODUCT_NOT_FOUND");
  res.json({
    success: true,
    data: {
      id: product._id,
      name: product.name,
      description: product.storefront?.description || product.description || "",
      sku: product.sku,
      barcode: product.barcode,
      categoryId: product.categoryId,
      subcategory: product.subcategory,
      brand: product.brand,
      productType: product.productType,
      tags: product.tags,
      image: product.storefront?.images?.[0] ?? product.image ?? "",
      images: product.storefront?.images ?? [],
      price: product.storefront?.price ?? product.sellingPrice,
      unit: product.unitOfMeasurement,
      variants: product.variants.filter((variant) => variant.status === "active").map((variant) => ({
        id: variant._id,
        name: variant.name,
        sku: variant.sku,
        barcode: variant.barcode,
        attributes: variant.attributes,
        price: variant.sellingPrice,
      })),
      storePublished: product.storefront?.published ?? false,
      updatedAt: product.updatedAt,
    },
  });
};

export const listPublicInventory: RequestHandler = async (req, res) => {
  const { businessId } = context(req);
  const parsed = pageSchema.safeParse(req.query);
  if (!parsed.success) invalidQuery(parsed.error);
  const { page, limit, q, productId } = parsed.data;
  const expression = q ? new RegExp(safeSearch(q), "i") : undefined;
  const filter = {
    businessId,
    status: "active" as const,
    trackInventory: true,
    ...(productId ? { _id: productId } : {}),
    ...(expression ? { $or: [{ name: expression }, { sku: expression }] } : {}),
  };
  const [products, total] = await Promise.all([
    Product.find(filter).select("name sku reorderLevel variants").sort({ name: 1, _id: 1 }).skip((page - 1) * limit).limit(limit).lean(),
    Product.countDocuments(filter),
  ]);
  const productIds = products.map((product) => product._id);
  const balances = await InventoryBalance.aggregate([
    { $match: { businessId: new mongoose.Types.ObjectId(businessId), productId: { $in: productIds } } },
    { $group: { _id: { productId: "$productId", variantId: "$variantId" }, quantityOnHand: { $sum: "$quantityOnHand" } } },
  ]);
  const balanceMap = new Map<string, number>();
  for (const balance of balances) {
    balanceMap.set(`${String(balance._id.productId)}:${balance._id.variantId ? String(balance._id.variantId) : ""}`, balance.quantityOnHand);
  }
  res.json({
    success: true,
    data: products.map((product) => ({
      productId: product._id,
      sku: product.sku,
      variants: product.variants.filter((variant) => variant.status === "active").length
        ? product.variants.filter((variant) => variant.status === "active").map((variant) => ({
          variantId: variant._id,
          sku: variant.sku,
          quantityAvailable: balanceMap.get(`${String(product._id)}:${String(variant._id)}`) ?? 0,
          inStock: (balanceMap.get(`${String(product._id)}:${String(variant._id)}`) ?? 0) > 0,
        }))
        : [{
          variantId: null,
          quantityAvailable: balanceMap.get(`${String(product._id)}:`) ?? 0,
          inStock: (balanceMap.get(`${String(product._id)}:`) ?? 0) > 0,
        }],
    })),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  });
};

export const getPublicInventory: RequestHandler = async (req, res) => {
  const { businessId } = context(req);
  if (!mongoose.isValidObjectId(req.params.productId))
    throw new ApiError(404, "Product inventory not found", "INVENTORY_NOT_FOUND");
  const product = await Product.findOne({
    _id: req.params.productId,
    businessId,
    status: "active",
    trackInventory: true,
  }).select("name sku variants");
  if (!product) throw new ApiError(404, "Product inventory not found", "INVENTORY_NOT_FOUND");
  const balances = await InventoryBalance.aggregate([
    { $match: { businessId: new mongoose.Types.ObjectId(businessId), productId: product._id } },
    { $group: { _id: "$variantId", quantityOnHand: { $sum: "$quantityOnHand" } } },
  ]);
  const balanceMap = new Map(balances.map((balance) => [balance._id ? String(balance._id) : "", balance.quantityOnHand]));
  const activeVariants = product.variants.filter((variant) => variant.status === "active");
  res.json({
    success: true,
    data: {
      productId: product._id,
      sku: product.sku,
      variants: activeVariants.length
        ? activeVariants.map((variant) => {
          const quantityAvailable = balanceMap.get(String(variant._id)) ?? 0;
          return { variantId: variant._id, sku: variant.sku, quantityAvailable, inStock: quantityAvailable > 0 };
        })
        : [{
          variantId: null,
          quantityAvailable: balanceMap.get("") ?? 0,
          inStock: (balanceMap.get("") ?? 0) > 0,
        }],
    },
  });
};

export const listPublicCustomers: RequestHandler = async (req, res) => {
  const { businessId } = context(req);
  const parsed = pageSchema.safeParse(req.query);
  if (!parsed.success) invalidQuery(parsed.error);
  const { page, limit, q } = parsed.data;
  const expression = q ? new RegExp(safeSearch(q), "i") : undefined;
  const customersQuery = User.find()
    .where("businessId").equals(businessId)
    .where("role").equals(UserRole.CUSTOMER)
    .where("status").equals("active");
  if (expression) customersQuery.or([
    { name: expression },
    { email: expression },
    { phone: expression },
    { customerCode: expression },
  ]);
  const countQuery = User.countDocuments()
    .where("businessId").equals(businessId)
    .where("role").equals(UserRole.CUSTOMER)
    .where("status").equals("active");
  if (expression) countQuery.or([
    { name: expression },
    { email: expression },
    { phone: expression },
    { customerCode: expression },
  ]);
  const [customers, total] = await Promise.all([
    customersQuery.select("name email phone customerCode createdAt").sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    countQuery,
  ]);
  res.json({
    success: true,
    data: customers.map(({ _id, name, email, phone, customerCode, createdAt }) => ({ id: _id, name, email, phone, customerReference: customerCode, createdAt })),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  });
};

export const testDeveloperApiConnection: RequestHandler = (req, res) => {
  const api = context(req);
  if (api.environment !== "test") throw new ApiError(404, "Test endpoint not found", "NOT_FOUND");
  res.json({ success: true, data: { authenticated: true, environment: "test" }, message: "Test API key is valid. Test credentials cannot access live business records." });
};
