import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { ApiError } from "../utils/ApiError.js";
import { InventoryBalance } from "../models/InventoryBalance.js";
import { InventoryMovement } from "../models/InventoryMovement.js";
import { Product } from "../models/Product.js";
import { ProductCategory } from "../models/ProductCategory.js";
import { Warehouse } from "../models/Warehouse.js";
import { InventorySettings } from "../models/InventorySettings.js";
import {
  ensureDefaultWarehouse,
  postInventoryMovement,
} from "../services/inventory.service.js";
import { permanentlyDeleteProduct } from "../services/product-deletion.service.js";

function scope(req: Parameters<RequestHandler>[0]) {
  if (
    !req.auth?.userId ||
    !req.auth.businessId ||
    !["BUSINESS_ADMIN", "STAFF"].includes(req.auth.role)
  )
    throw new ApiError(
      403,
      "A signed-in business user is required",
      "BUSINESS_REQUIRED",
    );
  return { businessId: req.auth.businessId, actorId: req.auth.userId };
}
function id(value: string | string[] | undefined) {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}
function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function duplicateKeyError(error: unknown): never {
  if ((error as { code?: number }).code === 11000) {
    const duplicate = error as { keyPattern?: Record<string, unknown>; keyValue?: Record<string, unknown> };
    const fields = Object.keys(duplicate.keyPattern ?? {});
    const identifier = String(duplicate.keyValue?.identifierKeys ?? "");
    if (fields.includes("identifierKeys") && identifier.startsWith("sku:")) throw new ApiError(409, "This SKU is already assigned to another product in your business.", "PRODUCT_SKU_ALREADY_EXISTS", { field: "sku" });
    if (fields.includes("identifierKeys") && identifier.startsWith("barcode:")) throw new ApiError(409, "This barcode already belongs to another product or product variant in your business.", "PRODUCT_BARCODE_ALREADY_EXISTS", { field: "barcode" });
    if (fields.some((field) => /sku/i.test(field))) throw new ApiError(409, "This SKU is already assigned to another product in your business.", "PRODUCT_SKU_ALREADY_EXISTS", { field: "sku" });
    if (fields.some((field) => /barcode/i.test(field))) throw new ApiError(409, "This barcode already belongs to another product or product variant in your business.", "PRODUCT_BARCODE_ALREADY_EXISTS", { field: "barcode" });
    throw new ApiError(409, "A product identifier is already assigned to another product. Check the SKU and barcode.", "DUPLICATE_PRODUCT_IDENTIFIER");
  }
  throw error;
}
function namedDuplicateError(error: unknown, message: string, code: string): never {
  if ((error as { code?: number }).code === 11000) throw new ApiError(409, message, code);
  throw error;
}

const variantSchema = z.object({
  _id: z.string().regex(/^[a-fA-F0-9]{24}$/).optional(),
  name: z.string().trim().min(1).max(120),
  attributes: z.record(z.string(), z.string().trim().max(80)).default({}),
  sku: z.string().trim().min(1).max(80),
  barcode: z.string().trim().max(100).optional().or(z.literal("")),
  costPrice: z.number().finite().min(0),
  sellingPrice: z.number().finite().min(0),
  reorderLevel: z.number().finite().min(0).default(0),
  status: z.enum(["active", "archived"]).default("active"),
});
const productSchema = z.object({
  name: z.string().trim().min(1).max(180),
  description: z.string().trim().max(5000).optional().default(""),
  sku: z.string().trim().min(1).max(80),
  barcode: z.string().trim().max(100).optional().or(z.literal("")),
  categoryId: z
    .string()
    .regex(/^[a-fA-F0-9]{24}$/)
    .optional()
    .or(z.literal("")),
  subcategory: z.string().trim().max(100).optional().default(""),
  brand: z.string().trim().max(120).optional().default(""),
  productType: z
    .enum([
      "physical",
      "service",
      "digital",
      "raw_material",
      "consumable",
      "finished_product",
      "bundle",
    ])
    .default("physical"),
  tags: z.array(z.string().trim().min(1).max(40)).max(30).default([]),
  image: z.string().url().max(2000).optional().or(z.literal("")),
  storefront: z.object({
    published: z.boolean().default(false),
    description: z.string().trim().max(2000).default(""),
    price: z.number().finite().min(0).optional(),
    featured: z.boolean().default(false),
    trackManualStock: z.boolean().default(false),
    availableQuantity: z.number().finite().min(0).optional(),
    images: z.array(z.string().url().max(2000)).max(8).default([]),
  }).default({
    published: false,
    description: "",
    featured: false,
    trackManualStock: false,
    images: [],
  }),
  costPrice: z.number().finite().min(0),
  sellingPrice: z.number().finite().min(0),
  wholesalePrice: z.number().finite().min(0).optional(),
  minimumSellingPrice: z.number().finite().min(0).optional(),
  taxRate: z.number().finite().min(0).max(100).default(0),
  trackInventory: z.boolean().default(true),
  reorderLevel: z.number().finite().min(0).default(0),
  reorderQuantity: z.number().finite().min(0).default(0),
  maximumStockLevel: z.number().finite().min(0).optional(),
  defaultWarehouseId: z
    .string()
    .regex(/^[a-fA-F0-9]{24}$/)
    .optional()
    .or(z.literal("")),
  unitOfMeasurement: z.string().trim().min(1).max(40).default("piece"),
  variants: z.array(variantSchema).max(100).default([]),
  expiryTrackingEnabled: z.boolean().default(false),
  batchTrackingEnabled: z.boolean().default(false),
  serialTrackingEnabled: z.boolean().default(false),
  status: z.enum(["active", "archived"]).default("active"),
});

async function parseProduct(
  body: unknown,
  businessId: string,
  currentId?: string,
) {
  const parsed = productSchema.safeParse(body);
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path.map(String).join(".");
      if (!field || errors[field]) continue;
      const label = field === "name" ? "product name" : field === "sku" ? "SKU" : field === "sellingPrice" ? "selling price" : field === "costPrice" ? "cost price" : field;
      errors[field] = issue.code === "too_small" ? `Enter a valid ${label}.` : issue.code === "invalid_type" ? `Provide a valid ${label}.` : issue.message;
    }
    throw new ApiError(400, "Please correct the highlighted product details.", "INVALID_PRODUCT", { errors });
  }
  const data = parsed.data;
  if (data.expiryTrackingEnabled || data.batchTrackingEnabled || data.serialTrackingEnabled) throw new ApiError(422, "Batch, expiry and serial tracking are reserved for a later inventory phase", "ADVANCED_TRACKING_NOT_ENABLED");
  if (currentId && data.status === "archived") {
    const [balance, pendingMovement] = await Promise.all([
      InventoryBalance.exists({ businessId, productId: currentId, quantityOnHand: { $ne: 0 } }),
      InventoryMovement.exists({ businessId, productId: currentId, operationStatus: "pending" }),
    ]);
    if (balance || pendingMovement)
      throw new ApiError(409, "Issue or reconcile existing stock movements before archiving this product", "PRODUCT_HAS_STOCK");
  }
  const skus = [data.sku, ...data.variants.map((variant) => variant.sku)].map(
    (sku) => sku.trim().toUpperCase(),
  );
  const barcodes = [
    data.barcode,
    ...data.variants.map((variant) => variant.barcode),
  ]
    .filter((value): value is string => Boolean(value))
    .map((barcode) => barcode.trim());
  if (new Set(skus).size !== skus.length) throw new ApiError(409, "This SKU is repeated in the product or its variants. Assign a different SKU to each item.", "PRODUCT_SKU_ALREADY_EXISTS", { field: "variants" });
  if (new Set(barcodes).size !== barcodes.length) throw new ApiError(409, "This barcode is repeated in the product or its variants. Assign a different barcode to each item.", "PRODUCT_BARCODE_ALREADY_EXISTS", { field: "variants" });
  if (data.variants.length && !data.trackInventory)
    throw new ApiError(
      400,
      "Products with stock variants must track inventory",
      "VARIANT_INVENTORY_REQUIRED",
    );
  if (["service", "digital"].includes(data.productType) && data.trackInventory)
    throw new ApiError(
      400,
      "Services and digital products cannot track physical stock",
      "INVALID_TRACKING_MODE",
    );
  if (data.productType === "bundle")
    throw new ApiError(422, "Composite bundles are reserved for a later inventory phase", "BUNDLES_NOT_ENABLED");
  if (data.categoryId) {
    const category = await ProductCategory.findOne({
      _id: data.categoryId,
      businessId,
      status: "active",
    });
    if (!category)
      throw new ApiError(
        400,
        "Category does not belong to this business",
        "INVALID_CATEGORY",
      );
  }
  let defaultWarehouseId = data.defaultWarehouseId || "";
  if (defaultWarehouseId) {
    const warehouse = await Warehouse.findOne({
      _id: defaultWarehouseId,
      businessId,
      status: "active",
    });
    if (!warehouse)
      throw new ApiError(
        400,
        "Default warehouse does not belong to this business",
        "INVALID_WAREHOUSE",
      );
  } else if (data.trackInventory) {
    defaultWarehouseId = String((await ensureDefaultWarehouse(businessId))._id);
  }
  const existingSku = await Product.findOne({
    businessId,
    _id: { $ne: currentId },
    skuKeys: { $in: skus },
  });
  if (existingSku) throw new ApiError(409, "This SKU is already assigned to another product in your business.", "PRODUCT_SKU_ALREADY_EXISTS", { field: "sku" });
  if (barcodes.length) {
    const existingBarcode = await Product.findOne({ businessId, _id: { $ne: currentId }, barcodeKeys: { $in: barcodes } });
    if (existingBarcode) throw new ApiError(409, "This barcode already belongs to another product or product variant in your business.", "PRODUCT_BARCODE_ALREADY_EXISTS", { field: "barcode" });
  }
  let variants: any[] = data.variants;
  if (currentId) {
    const current = await Product.findOne({ _id: currentId, businessId }).select("variants trackInventory");
    if (!current) throw new ApiError(404, "Product not found", "PRODUCT_NOT_FOUND");
    const keptIds = new Set(variants.map((variant) => variant._id).filter(Boolean));
    for (const oldVariant of current.variants) {
      if (keptIds.has(String(oldVariant._id))) continue;
      const [balance, movement] = await Promise.all([
        InventoryBalance.exists({ businessId, productId: currentId, variantId: oldVariant._id, quantityOnHand: { $ne: 0 } }),
        InventoryMovement.exists({ businessId, productId: currentId, variantId: oldVariant._id }),
      ]);
      if (balance || movement) throw new ApiError(409, `Variant ${oldVariant.sku} has stock history and cannot be removed`, "VARIANT_HAS_HISTORY");
    }
    variants = variants.map((variant) => {
      if (!variant._id) return variant;
      const old = current.variants.find((item) => String(item._id) === variant._id);
      if (!old) throw new ApiError(400, "Variant does not belong to this product", "INVALID_VARIANT");
      return { ...variant, _id: old._id };
    });
    if (!data.trackInventory && current.trackInventory) {
      const stockExists = await InventoryBalance.exists({ businessId, productId: currentId, quantityOnHand: { $ne: 0 } });
      if (stockExists) throw new ApiError(409, "Issue or count existing stock before disabling inventory tracking", "PRODUCT_HAS_STOCK");
    }
  }
  if (!currentId && data.variants.some((variant) => variant._id))
    throw new ApiError(400, "New product variants cannot supply database identifiers", "INVALID_VARIANT");
  return {
    ...data,
    sku: data.sku.trim().toUpperCase(),
    identifierKeys: [...skus.map((sku) => `sku:${sku}`), ...barcodes.map((barcode) => `barcode:${barcode}`)],
    skuKeys: skus,
    barcode: data.barcode || undefined,
    barcodeKeys: barcodes.length ? barcodes : undefined,
    categoryId: data.categoryId || undefined,
    defaultWarehouseId: defaultWarehouseId || undefined,
    variants: variants.map((variant) => ({
      ...variant,
      sku: variant.sku.trim().toUpperCase(),
      barcode: variant.barcode || undefined,
    })),
  };
}

async function stocksFor(
  businessId: string,
  productIds?: mongoose.Types.ObjectId[],
) {
  return InventoryBalance.aggregate([
    {
      $match: {
        businessId: new mongoose.Types.ObjectId(businessId),
        ...(productIds ? { productId: { $in: productIds } } : {}),
      },
    },
    {
      $group: {
        _id: {
          productId: "$productId",
          variantId: "$variantId",
          warehouseId: "$warehouseId",
        },
        quantityOnHand: { $sum: "$quantityOnHand" },
        inventoryValue: { $sum: "$inventoryValue" },
        averageCost: { $avg: "$averageCost" },
      },
    },
  ]);
}

export const listProducts: RequestHandler = async (req, res) => {
  const { businessId } = scope(req);
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
  const filter: any = {
    businessId,
    status:
      typeof req.query.status === "string"
        ? req.query.status
        : { $ne: "deleted" },
  };
  if (
    typeof req.query.categoryId === "string" &&
    mongoose.isValidObjectId(req.query.categoryId)
  )
    filter.categoryId = req.query.categoryId;
  if (typeof req.query.q === "string" && req.query.q.trim()) {
    const q = escapeRegex(req.query.q.trim().slice(0, 100));
    filter.$or = [
      { name: { $regex: q, $options: "i" } },
      { sku: { $regex: q, $options: "i" } },
      { barcode: { $regex: q, $options: "i" } },
      { "variants.sku": { $regex: q, $options: "i" } },
      { "variants.barcode": { $regex: q, $options: "i" } },
    ];
  }
  const [products, total] = await Promise.all([
    Product.find(filter)
      .sort({ updatedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Product.countDocuments(filter),
  ]);
  const productIds = products.map((product) => product._id);
  const balances = await InventoryBalance.find({
    businessId,
    productId: { $in: productIds },
  }).lean();
  const items = products.map((product) => {
    const productBalances = balances.filter(
      (balance) => String(balance.productId) === String(product._id),
    );
    const variantStock = (variantId?: string) =>
      productBalances
        .filter(
          (balance) => String(balance.variantId ?? "") === (variantId ?? ""),
        )
        .reduce((sum, balance) => sum + balance.quantityOnHand, 0);
    return {
      ...product,
      stockOnHand: productBalances.reduce(
        (sum, balance) => sum + balance.quantityOnHand,
        0,
      ),
      inventoryValue: productBalances.reduce(
        (sum, balance) => sum + balance.inventoryValue,
        0,
      ),
      stockByVariant: product.variants.map((variant) => ({
        variantId: String(variant._id),
        quantityOnHand: variantStock(String(variant._id)),
      })),
    };
  });
  res.json({ items, page, limit, total, pages: Math.ceil(total / limit) });
};

export const createProduct: RequestHandler = async (req, res) => {
  const { businessId, actorId } = scope(req);
  const input = await parseProduct(req.body, businessId);
  try {
    const product = await Product.create({
      businessId,
      ...input,
      createdBy: actorId,
      updatedBy: actorId,
    });
    res.status(201).json({ product });
  } catch (error) {
    duplicateKeyError(error);
  }
};

/** Imports catalogue rows in bounded chunks. Stock quantities are never overwritten here. */
export const bulkImportProducts: RequestHandler = async (req, res) => {
  const { businessId, actorId } = scope(req);
  const parsed = z.object({ rows: z.array(z.record(z.string(), z.unknown())).min(1).max(250) }).safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, "Upload between 1 and 250 product rows per batch", "INVALID_PRODUCT_IMPORT");
  const createdProducts: { row: number; id: string; name: string }[] = [];
  const errors: { row: number; message: string }[] = [];
  for (const [index, row] of parsed.data.rows.entries()) {
    const rowNumber = index + 2;
    try {
      const rawStock = row.initialStock ?? row.stock;
      const initialStock = rawStock == null || String(rawStock).trim() === "" ? 0 : Number(rawStock);
      if (!Number.isFinite(initialStock) || initialStock < 0)
        throw new ApiError(400, "Initial stock must be a non-negative number", "INVALID_IMPORT_STOCK");
      if (Number.isFinite(initialStock) && initialStock > 0)
        throw new ApiError(400, "This import only creates catalogue records. Receive opening stock through the stock ledger after import.", "IMPORT_STOCK_REQUIRES_LEDGER");
      let categoryId = String(row.categoryId ?? "").trim();
      const categoryName = String(row.categoryName ?? row.category ?? "").trim();
      if (!categoryId && categoryName) {
        const category = await ProductCategory.findOne({ businessId, name: { $regex: `^${escapeRegex(categoryName)}$`, $options: "i" }, status: "active" }).select("_id").lean();
        if (!category) throw new ApiError(400, `Category “${categoryName}” does not exist in this business`, "INVALID_CATEGORY");
        categoryId = String(category._id);
      }
      const body = {
        name: String(row.name ?? row.productName ?? "").trim(),
        description: String(row.description ?? "").trim(),
        sku: String(row.sku ?? "").trim(),
        barcode: String(row.barcode ?? "").trim(),
        categoryId,
        brand: String(row.brand ?? "").trim(),
        productType: String(row.productType ?? "physical").trim().toLowerCase(),
        costPrice: Number(row.costPrice ?? 0),
        sellingPrice: Number(row.sellingPrice ?? row.price),
        wholesalePrice: row.wholesalePrice === "" || row.wholesalePrice == null ? undefined : Number(row.wholesalePrice),
        taxRate: Number(row.taxRate ?? 0),
        trackInventory: row.trackInventory === false || String(row.trackInventory).toLowerCase() === "false" ? false : true,
        reorderLevel: Number(row.reorderLevel ?? row.minimumStock ?? 0),
        unitOfMeasurement: String(row.unitOfMeasurement ?? row.unit ?? "piece").trim(),
        status: String(row.status ?? "active").trim().toLowerCase(),
      };
      const input = await parseProduct(body, businessId);
      const product = await Product.create({ businessId, ...input, createdBy: actorId, updatedBy: actorId });
      createdProducts.push({ row: rowNumber, id: String(product._id), name: product.name });
    } catch (error) {
      const message = error instanceof ApiError ? error.message : (error as { code?: number }).code === 11000 ? "SKU or barcode already exists in this business" : error instanceof Error ? error.message : "This row could not be imported";
      errors.push({ row: rowNumber, message });
    }
  }
  res.status(errors.length ? 207 : 201).json({ total: parsed.data.rows.length, imported: createdProducts.length, failed: errors.length, createdProducts, errors, stockPolicy: "Stock values are not imported. Use the stock ledger to receive opening stock." });
};

/** Resolve a scanned barcode only within the authenticated business. */
export const lookupProductBarcode: RequestHandler = async (req, res) => {
  const { businessId } = scope(req);
  const parsed = z.object({ barcode: z.string().trim().min(1).max(100) }).safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, "Enter a valid barcode", "INVALID_BARCODE");
  const barcode = parsed.data.barcode;
  const products = await Product.find({
    businessId,
    status: "active",
    $or: [{ barcode }, { "variants.barcode": barcode }],
  }).select("name sku barcode barcodeKeys sellingPrice taxRate trackInventory unitOfMeasurement status variants").limit(3).lean();
  const matches = products.flatMap((product) => {
    const variants = product.variants.filter((variant) => variant.status === "active" && variant.barcode === barcode);
    return [
      ...variants.map((variant) => ({ product, variant })),
      ...(product.barcode === barcode ? [{ product, variant: undefined }] : []),
    ];
  });
  if (!matches.length) throw new ApiError(404, "We couldn't find a product with this barcode. Check the code or search by product name.", "PRODUCT_NOT_FOUND", { field: "barcode" });
  if (matches.length !== 1) throw new ApiError(409, "This barcode is assigned more than once. Ask a business administrator to resolve the duplicate before selling it.", "BARCODE_ASSIGNMENT_CONFLICT");
  const { product, variant } = matches[0]!;
  if (!variant && product.variants.some((item) => item.status === "active"))
    throw new ApiError(409, "This barcode points to a product with variants. Assign a barcode to each sellable variant before scanning it.", "BARCODE_VARIANT_REQUIRED");
  const balanceQuery = InventoryBalance.find({ businessId, productId: product._id, variantId: variant ? variant._id : { $in: [null] } }).select("quantityOnHand").lean();
  const balances = await balanceQuery;
  res.json({ item: {
    _id: String(product._id), productId: String(product._id),
    ...(variant ? { variantId: String(variant._id), variantName: variant.name } : {}),
    name: variant ? `${product.name} · ${variant.name}` : product.name,
    sku: variant?.sku ?? product.sku, barcode, sellingPrice: variant?.sellingPrice ?? product.sellingPrice,
    taxRate: product.taxRate, trackInventory: product.trackInventory,
    stockOnHand: balances.reduce((total, balance) => total + balance.quantityOnHand, 0),
    unitOfMeasurement: product.unitOfMeasurement, status: product.status,
  } });
};

export const getProduct: RequestHandler = async (req, res) => {
  const { businessId } = scope(req);
  const productId = id(req.params.id);
  if (!mongoose.isValidObjectId(productId))
    throw new ApiError(404, "Product not found", "PRODUCT_NOT_FOUND");
  const product = await Product.findOne({ _id: productId, businessId });
  if (!product)
    throw new ApiError(404, "Product not found", "PRODUCT_NOT_FOUND");
  const balances = await InventoryBalance.find({ businessId, productId })
    .populate("warehouseId", "name code")
    .lean();
  const movements = await InventoryMovement.find({
    businessId,
    productId,
    operationStatus: "posted",
  })
    .sort({ createdAt: -1 })
    .limit(20)
    .lean();
  res.json({ product, balances, movements });
};

export const getProductStock: RequestHandler = async (req, res) => {
  const { businessId } = scope(req);
  const productId = id(req.params.id);
  if (!mongoose.isValidObjectId(productId)) throw new ApiError(404, "Product not found", "PRODUCT_NOT_FOUND");
  const product = await Product.findOne({ _id: productId, businessId }).select("_id");
  if (!product) throw new ApiError(404, "Product not found", "PRODUCT_NOT_FOUND");
  const balances = await InventoryBalance.find({ businessId, productId }).populate("warehouseId", "name code").lean();
  res.json({ balances, totalQuantity: balances.reduce((sum, balance) => sum + balance.quantityOnHand, 0), totalValue: balances.reduce((sum, balance) => sum + balance.inventoryValue, 0) });
};
export const getProductMovements: RequestHandler = async (req, res) => {
  const { businessId } = scope(req);
  const productId = id(req.params.id);
  if (!mongoose.isValidObjectId(productId)) throw new ApiError(404, "Product not found", "PRODUCT_NOT_FOUND");
  if (!await Product.exists({ _id: productId, businessId })) throw new ApiError(404, "Product not found", "PRODUCT_NOT_FOUND");
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const filter = { businessId, productId, operationStatus: "posted" as const };
  const [items, total] = await Promise.all([InventoryMovement.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate("warehouseId", "name code").populate("createdBy", "name").lean(), InventoryMovement.countDocuments(filter)]);
  res.json({ items, page, limit, total, pages: Math.ceil(total / limit) });
};

export const updateProduct: RequestHandler = async (req, res) => {
  const { businessId, actorId } = scope(req);
  const productId = id(req.params.id);
  if (!mongoose.isValidObjectId(productId))
    throw new ApiError(404, "Product not found", "PRODUCT_NOT_FOUND");
  const product = await Product.findOne({ _id: productId, businessId });
  if (!product)
    throw new ApiError(404, "Product not found", "PRODUCT_NOT_FOUND");
  const input = await parseProduct(
    { ...product.toObject(), ...req.body },
    businessId,
    productId,
  );
  try {
    Object.assign(product, input, { updatedBy: actorId });
    await product.save();
    res.json({ product });
  } catch (error) {
    duplicateKeyError(error);
  }
};

export const archiveProduct: RequestHandler = async (req, res) => {
  const { businessId, actorId } = scope(req);
  const productId = id(req.params.id);
  if (!mongoose.isValidObjectId(productId))
    throw new ApiError(404, "Product not found", "PRODUCT_NOT_FOUND");
  const product = await Product.findOne({ _id: productId, businessId });
  if (!product)
    throw new ApiError(404, "Product not found", "PRODUCT_NOT_FOUND");
  const [balance, pendingMovement] = await Promise.all([
    InventoryBalance.exists({ businessId, productId, quantityOnHand: { $ne: 0 } }),
    InventoryMovement.exists({ businessId, productId, operationStatus: "pending" }),
  ]);
  if (balance || pendingMovement)
    throw new ApiError(409, "Issue or reconcile existing stock movements before archiving this product", "PRODUCT_HAS_STOCK");
  product.status = "archived";
  product.updatedBy = new mongoose.Types.ObjectId(actorId);
  await product.save();
  res.json({ product });
};

export const deleteProductPermanently: RequestHandler = async (req, res) => {
  const { businessId } = scope(req);
  await permanentlyDeleteProduct(businessId, id(req.params.id));
  res.status(204).end();
};

export const listCategories: RequestHandler = async (req, res) => {
  const { businessId } = scope(req);
  const categories = await ProductCategory.find({
    businessId,
    status: "active",
  })
    .sort({ name: 1 })
    .lean();
  const counts = await Product.aggregate([
    {
      $match: {
        businessId: new mongoose.Types.ObjectId(businessId),
        status: "active",
      },
    },
    { $group: { _id: "$categoryId", count: { $sum: 1 } } },
  ]);
  const byId = new Map(counts.map((item) => [String(item._id), item.count]));
  res.json({
    items: categories.map((category) => ({
      ...category,
      productCount: byId.get(String(category._id)) ?? 0,
    })),
  });
};
export const createCategory: RequestHandler = async (req, res) => {
  const { businessId, actorId } = scope(req);
  const parsed = z
    .object({
      name: z.string().trim().min(1).max(100),
      description: z.string().trim().max(500).optional(),
      parentId: z
        .string()
        .regex(/^[a-fA-F0-9]{24}$/)
        .optional(),
    })
    .safeParse(req.body);
  if (!parsed.success)
    throw new ApiError(400, "Enter a valid category", "INVALID_CATEGORY");
  if (
    parsed.data.parentId &&
    !(await ProductCategory.exists({
      _id: parsed.data.parentId,
      businessId,
      status: "active",
    }))
  )
    throw new ApiError(
      400,
      "Parent category does not belong to this business",
      "INVALID_CATEGORY",
    );
  try {
    const category = await ProductCategory.create({
      ...parsed.data,
      businessId,
      createdBy: actorId,
    });
    res.status(201).json({ category });
  } catch (error) {
    namedDuplicateError(error, "A category with this name already exists at that level", "DUPLICATE_CATEGORY");
  }
};
export const updateCategory: RequestHandler = async (req, res) => {
  const { businessId } = scope(req);
  const categoryId = id(req.params.id);
  if (!mongoose.isValidObjectId(categoryId))
    throw new ApiError(404, "Category not found", "CATEGORY_NOT_FOUND");
  const category = await ProductCategory.findOne({
    _id: categoryId,
    businessId,
  });
  if (!category)
    throw new ApiError(404, "Category not found", "CATEGORY_NOT_FOUND");
  const parsed = z
    .object({
      name: z.string().trim().min(1).max(100).optional(),
      description: z.string().trim().max(500).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success)
    throw new ApiError(400, "Invalid category details", "INVALID_CATEGORY");
  Object.assign(category, parsed.data);
  try {
    await category.save();
  } catch (error) {
    namedDuplicateError(error, "A category with this name already exists at that level", "DUPLICATE_CATEGORY");
  }
  res.json({ category });
};
export const deleteCategory: RequestHandler = async (req, res) => {
  const { businessId } = scope(req);
  const categoryId = id(req.params.id);
  if (!mongoose.isValidObjectId(categoryId))
    throw new ApiError(404, "Category not found", "CATEGORY_NOT_FOUND");
  const category = await ProductCategory.findOne({
    _id: categoryId,
    businessId,
  });
  if (!category)
    throw new ApiError(404, "Category not found", "CATEGORY_NOT_FOUND");
  const [products, children] = await Promise.all([
    Product.exists({ businessId, categoryId }),
    ProductCategory.exists({ businessId, parentId: categoryId }),
  ]);
  if (products || children)
    throw new ApiError(
      409,
      "Reassign products and subcategories before deleting this category",
      "CATEGORY_IN_USE",
    );
  await category.deleteOne();
  res.status(204).end();
};

export const listWarehouses: RequestHandler = async (req, res) => {
  const { businessId, actorId } = scope(req);
  await ensureDefaultWarehouse(businessId, actorId);
  const items = await Warehouse.find({ businessId, status: "active" })
    .sort({ isDefault: -1, name: 1 })
    .lean();
  res.json({ items });
};
export const createWarehouse: RequestHandler = async (req, res) => {
  const { businessId, actorId } = scope(req);
  const parsed = z
    .object({
      name: z.string().trim().min(1).max(120),
      code: z.string().trim().min(1).max(32),
      address: z.string().trim().max(500).optional(),
      contactPerson: z.string().trim().max(120).optional(),
      phone: z.string().trim().max(50).optional(),
      description: z.string().trim().max(500).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success)
    throw new ApiError(
      400,
      "Name and unique warehouse code are required",
      "INVALID_WAREHOUSE",
    );
  try {
    const warehouse = await Warehouse.create({
      ...parsed.data,
      businessId,
      code: parsed.data.code.toUpperCase(),
      createdBy: actorId,
    });
    res.status(201).json({ warehouse });
  } catch (error) {
    namedDuplicateError(error, "A warehouse with this code already exists in this business", "DUPLICATE_WAREHOUSE_CODE");
  }
};

export const receiveStock: RequestHandler = async (req, res) => {
  const { businessId, actorId } = scope(req);
  const parsed = z
    .object({
      productId: z.string().regex(/^[a-fA-F0-9]{24}$/),
      variantId: z
        .string()
        .regex(/^[a-fA-F0-9]{24}$/)
        .optional(),
      warehouseId: z
        .string()
        .regex(/^[a-fA-F0-9]{24}$/)
        .optional(),
      quantity: z.number().finite().positive(),
      unitCost: z.number().finite().min(0),
      movementType: z
        .enum(["opening_stock", "stock_received"])
        .default("stock_received"),
      reason: z.string().trim().min(2).max(160),
      reference: z.string().trim().max(120).optional(),
      notes: z.string().trim().max(1000).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success)
    throw new ApiError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid stock receipt",
      "INVALID_STOCK_RECEIPT",
    );
  const warehouseId =
    parsed.data.warehouseId ??
    String((await ensureDefaultWarehouse(businessId, actorId))._id);
  const result = await postInventoryMovement({
    ...parsed.data,
    businessId,
    actorId,
    warehouseId,
    direction: "in",
    idempotencyKey: req.header("Idempotency-Key") ?? "",
  });
  res.status(result.duplicate ? 200 : 201).json(result);
};
export const issueStock: RequestHandler = async (req, res) => {
  const { businessId, actorId } = scope(req);
  const parsed = z
    .object({
      productId: z.string().regex(/^[a-fA-F0-9]{24}$/),
      variantId: z
        .string()
        .regex(/^[a-fA-F0-9]{24}$/)
        .optional(),
      warehouseId: z
        .string()
        .regex(/^[a-fA-F0-9]{24}$/)
        .optional(),
      quantity: z.number().finite().positive(),
      reason: z.string().trim().min(2).max(160),
      reference: z.string().trim().max(120).optional(),
      notes: z.string().trim().max(1000).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success)
    throw new ApiError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid stock issue",
      "INVALID_STOCK_ISSUE",
    );
  const warehouseId =
    parsed.data.warehouseId ??
    String((await ensureDefaultWarehouse(businessId, actorId))._id);
  const result = await postInventoryMovement({
    ...parsed.data,
    businessId,
    actorId,
    warehouseId,
    direction: "out",
    movementType: "stock_issued",
    idempotencyKey: req.header("Idempotency-Key") ?? "",
  });
  res.status(result.duplicate ? 200 : 201).json(result);
};

export const getStock: RequestHandler = async (req, res) => {
  const { businessId } = scope(req);
  const filter: any = { businessId };
  if (
    typeof req.query.productId === "string" &&
    mongoose.isValidObjectId(req.query.productId)
  )
    filter.productId = req.query.productId;
  if (
    typeof req.query.warehouseId === "string" &&
    mongoose.isValidObjectId(req.query.warehouseId)
  )
    filter.warehouseId = req.query.warehouseId;
  const items = await InventoryBalance.find(filter)
    .populate(
      "productId",
      "name sku unitOfMeasurement costPrice sellingPrice variants",
    )
    .populate("warehouseId", "name code")
    .sort({ updatedAt: -1 })
    .limit(500)
    .lean();
  res.json({ items });
};
export const listMovements: RequestHandler = async (req, res) => {
  const { businessId } = scope(req);
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const filter: any = { businessId, operationStatus: "posted" };
  for (const key of ["productId", "warehouseId"] as const)
    if (
      typeof req.query[key] === "string" &&
      mongoose.isValidObjectId(req.query[key])
    )
      filter[key] = req.query[key];
  if (typeof req.query.type === "string") filter.movementType = req.query.type;
  if (typeof req.query.from === "string" || typeof req.query.to === "string") {
    filter.createdAt = {};
    if (
      typeof req.query.from === "string" &&
      !Number.isNaN(Date.parse(req.query.from))
    )
      filter.createdAt.$gte = new Date(req.query.from);
    if (
      typeof req.query.to === "string" &&
      !Number.isNaN(Date.parse(req.query.to))
    )
      filter.createdAt.$lte = new Date(req.query.to);
  }
  const [items, total] = await Promise.all([
    InventoryMovement.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("productId", "name sku")
      .populate("warehouseId", "name code")
      .populate("createdBy", "name")
      .lean(),
    InventoryMovement.countDocuments(filter),
  ]);
  res.json({ items, page, limit, total, pages: Math.ceil(total / limit) });
};

export const getInventorySummary: RequestHandler = async (req, res) => {
  const { businessId } = scope(req);
  const productFilter: any = { businessId, status: "active" };
  const balanceFilter: any = { businessId };
  if (typeof req.query.categoryId === "string" && mongoose.isValidObjectId(req.query.categoryId)) productFilter.categoryId = req.query.categoryId;
  if (typeof req.query.warehouseId === "string" && mongoose.isValidObjectId(req.query.warehouseId)) balanceFilter.warehouseId = req.query.warehouseId;
  const movementFilter: any = { businessId, operationStatus: "posted" };
  if (balanceFilter.warehouseId) movementFilter.warehouseId = balanceFilter.warehouseId;
  const dateRange: any = {};
  if (typeof req.query.from === "string" && !Number.isNaN(Date.parse(req.query.from))) dateRange.$gte = new Date(req.query.from);
  if (typeof req.query.to === "string" && !Number.isNaN(Date.parse(req.query.to))) dateRange.$lte = new Date(req.query.to);
  if (Object.keys(dateRange).length) movementFilter.createdAt = dateRange;
  const products = await Product.find(productFilter)
    .select("name sku reorderLevel trackInventory categoryId variants status")
    .lean();
  const productIds = products.map((product) => product._id);
  const [balances, movementCount, warehouseTotals, categoryCounts] = await Promise.all([
      InventoryBalance.find({ ...balanceFilter, ...(productFilter.categoryId ? { productId: { $in: productIds } } : {}) }).lean(),
      InventoryMovement.countDocuments(movementFilter),
      InventoryBalance.aggregate([
        { $match: { ...balanceFilter, businessId: new mongoose.Types.ObjectId(businessId), ...(productFilter.categoryId ? { productId: { $in: productIds } } : {}) } },
        {
          $group: {
            _id: "$warehouseId",
            quantity: { $sum: "$quantityOnHand" },
            value: { $sum: "$inventoryValue" },
          },
        },
      ]),
      Product.aggregate([
        {
          $match: {
            ...productFilter,
            businessId: new mongoose.Types.ObjectId(businessId),
          },
        },
        { $group: { _id: "$categoryId", products: { $sum: 1 } } },
      ]),
  ]);
  const quantityForDimension = (productId: string, variantId?: string) => {
    const matchingBalances = balances.filter((balance) =>
      String(balance.productId) === productId &&
      String(balance.variantId ?? "") === (variantId ?? "")
    );
    return matchingBalances.reduce((sum, balance) => sum + balance.quantityOnHand, 0);
  };
  const stockDimensions: Array<{
    product: (typeof products)[number];
    variant: (typeof products)[number]["variants"][number] | undefined;
    quantity: number;
    reorderLevel: number;
  }> = [];
  for (const product of products) {
    if (!product.trackInventory) continue;
    const activeVariants = product.variants.filter((variant) => variant.status === "active");
    if (product.variants.length > 0 && activeVariants.length === 0) continue;
    if (!activeVariants.length) {
      stockDimensions.push({ product, variant: undefined, quantity: quantityForDimension(String(product._id)), reorderLevel: product.reorderLevel });
      continue;
    }
    for (const variant of activeVariants) {
      stockDimensions.push({
        product,
        variant,
        quantity: quantityForDimension(String(product._id), String(variant._id)),
        reorderLevel: variant.reorderLevel,
      });
    }
  }
  const lowStock = stockDimensions.filter((item) => item.quantity > 0 && item.quantity <= item.reorderLevel);
  const outOfStock = stockDimensions.filter((item) => item.quantity <= 0);
  const [warehouses, categories] = await Promise.all([
    Warehouse.find({ businessId }).select("name code").lean(),
    ProductCategory.find({ businessId }).select("name").lean(),
  ]);
  const warehouseName = new Map(
    warehouses.map((warehouse) => [String(warehouse._id), warehouse.name]),
  );
  const categoryName = new Map(
    categories.map((category) => [String(category._id), category.name]),
  );
  const stockByWarehouse = warehouseTotals.map((item) => ({
    warehouseId: item._id,
    name: warehouseName.get(String(item._id)) ?? "Warehouse",
    quantity: item.quantity,
    inventoryValue: item.value,
  }));
  res.json({
    summary: {
      totalProducts: products.length,
      totalStockQuantity: balances.reduce(
        (sum, balance) => sum + balance.quantityOnHand,
        0,
      ),
      totalInventoryValue: balances.reduce(
        (sum, balance) => sum + balance.inventoryValue,
        0,
      ),
      costOfGoodsInStock: balances.reduce(
        (sum, balance) => sum + balance.inventoryValue,
        0,
      ),
      lowStockProducts: new Set(lowStock.map((item) => String(item.product._id))).size,
      outOfStockProducts: new Set(outOfStock.map((item) => String(item.product._id))).size,
      totalStockMovements: movementCount,
    },
    alerts: [
      ...lowStock.map(({ product, variant, quantity }) => ({
        productId: product._id,
        ...(variant ? { variantId: variant._id, variantName: variant.name } : {}),
        name: product.name,
        sku: variant?.sku ?? product.sku,
        quantity,
        kind: "low_stock",
      })),
      ...outOfStock.map(({ product, variant, quantity }) => ({
        productId: product._id,
        ...(variant ? { variantId: variant._id, variantName: variant.name } : {}),
        name: product.name,
        sku: variant?.sku ?? product.sku,
        quantity,
        kind: "out_of_stock",
      })),
    ].slice(0, 20),
    stockByWarehouse,
    productsByCategory: categoryCounts.map((item) => ({
      categoryId: item._id,
      name: categoryName.get(String(item._id)) ?? "Uncategorized",
      products: item.products,
    })),
  });
};

export const getInventorySettings: RequestHandler = async (req, res) => {
  if (req.auth?.role !== "BUSINESS_ADMIN") throw new ApiError(403, "Only a business administrator can view inventory settings", "FORBIDDEN");
  const { businessId, actorId } = scope(req);
  const warehouse = await ensureDefaultWarehouse(businessId, actorId);
  const settings = await InventorySettings.findOneAndUpdate({ businessId }, { $setOnInsert: { businessId, defaultWarehouseId: warehouse._id, allowNegativeStock: false } }, { upsert: true, new: true, includeResultMetadata: false }).lean();
  res.json({ settings });
};
export const updateInventorySettings: RequestHandler = async (req, res) => {
  const { businessId, actorId } = scope(req);
  if (req.auth?.role !== "BUSINESS_ADMIN") throw new ApiError(403, "Only a business administrator can change inventory settings", "FORBIDDEN");
  const parsed = z.object({ allowNegativeStock: z.boolean(), confirmNegativeStockRisk: z.boolean().optional() }).safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, "Invalid inventory settings", "INVALID_SETTINGS");
  if (parsed.data.allowNegativeStock && !parsed.data.confirmNegativeStockRisk) throw new ApiError(400, "Confirm the negative-stock risk before enabling it", "NEGATIVE_STOCK_CONFIRMATION_REQUIRED");
  const warehouse = await ensureDefaultWarehouse(businessId, actorId);
  const settings = await InventorySettings.findOneAndUpdate({ businessId }, { $set: { allowNegativeStock: parsed.data.allowNegativeStock, defaultWarehouseId: warehouse._id } }, { upsert: true, new: true, includeResultMetadata: false });
  res.json({ settings });
};
