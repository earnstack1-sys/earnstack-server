import { createHash } from "node:crypto";
import mongoose from "mongoose";
import { ApiError } from "../utils/ApiError.js";
import { InventoryBalance } from "../models/InventoryBalance.js";
import { InventoryMovement } from "../models/InventoryMovement.js";
import { InventorySettings } from "../models/InventorySettings.js";
import { Product } from "../models/Product.js";
import { Warehouse } from "../models/Warehouse.js";

export async function ensureDefaultWarehouse(businessId: string, userId?: string) {
  let warehouse;
  try {
    warehouse = await Warehouse.findOneAndUpdate(
      { businessId, isDefault: true },
      { $setOnInsert: { businessId, name: "Main Warehouse", code: "MAIN", isDefault: true, status: "active", ...(userId ? { createdBy: userId } : {}) } },
      { upsert: true, new: true, setDefaultsOnInsert: true, includeResultMetadata: false },
    );
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    warehouse = await Warehouse.findOne({ businessId, isDefault: true });
  }
  if (!warehouse) throw new ApiError(500, "Could not initialize the default warehouse", "WAREHOUSE_INIT_FAILED");
  await InventorySettings.findOneAndUpdate({ businessId }, { $setOnInsert: { businessId, allowNegativeStock: false, defaultWarehouseId: warehouse._id } }, { upsert: true, setDefaultsOnInsert: true, includeResultMetadata: false });
  return warehouse;
}

function stableHash(value: unknown) { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }

export function calculateBalanceChange(input: { quantityBefore: number; inventoryValue: number; averageCost: number; direction: "in" | "out"; quantity: number; unitCost?: number; allowNegativeStock: boolean }) {
  const delta = input.direction === "in" ? input.quantity : -input.quantity;
  const quantityAfter = input.quantityBefore + delta;
  if (quantityAfter < 0 && !input.allowNegativeStock) {
    const available = Math.max(0, input.quantityBefore);
    throw new ApiError(409, `Only ${available} unit${available === 1 ? "" : "s"} are available, but this action requires ${input.quantity}.`, "INSUFFICIENT_STOCK", { details: { available, requested: input.quantity } });
  }
  const unitCost = input.direction === "in" ? input.unitCost ?? 0 : input.averageCost;
  const costedQuantity = input.direction === "out" ? Math.min(input.quantity, Math.max(0, input.quantityBefore)) : input.quantity;
  const totalValue = Math.round(costedQuantity * unitCost * 100) / 100;
  let inventoryValue: number;
  let averageCost: number;
  if (input.direction === "in" && input.quantityBefore < 0) {
    inventoryValue = Math.round(Math.max(0, quantityAfter) * unitCost * 100) / 100;
    averageCost = quantityAfter > 0 ? unitCost : 0;
  } else if (input.direction === "out" && quantityAfter < 0) {
    inventoryValue = 0;
    averageCost = input.averageCost;
  } else {
    inventoryValue = input.direction === "in"
      ? Math.round((input.inventoryValue + totalValue + Number.EPSILON) * 100) / 100
      : Math.max(0, Math.round((input.inventoryValue - totalValue + Number.EPSILON) * 100) / 100);
    averageCost = quantityAfter > 0 ? Math.round((inventoryValue / quantityAfter + Number.EPSILON) * 10000) / 10000 : 0;
  }
  return { quantityAfter, unitCost, totalValue, inventoryValue, averageCost, negativeStockOverride: quantityAfter < 0 };
}

export async function postInventoryMovement(input: {
  businessId: string; actorId: string; productId: string; variantId?: string; warehouseId: string;
  direction: "in" | "out"; quantity: number; unitCost?: number; movementType: "opening_stock" | "stock_received" | "stock_issued";
  reason: string; reference?: string; notes?: string; idempotencyKey: string;
}) {
  const [product, warehouse] = await Promise.all([
    Product.findOne({ _id: input.productId, businessId: input.businessId, status: "active" }),
    Warehouse.findOne({ _id: input.warehouseId, businessId: input.businessId, status: "active" }),
  ]);
  if (!product) throw new ApiError(404, "Active product not found", "PRODUCT_NOT_FOUND");
  if (!warehouse) throw new ApiError(404, "Active warehouse not found", "WAREHOUSE_NOT_FOUND");
  if (!product.trackInventory) throw new ApiError(409, "This product does not track physical inventory", "INVENTORY_NOT_TRACKED");
  const hasVariants = product.variants.some((variant) => variant.status === "active");
  if (hasVariants && !input.variantId) throw new ApiError(400, "Select a product variant", "VARIANT_REQUIRED");
  if (!hasVariants && input.variantId) throw new ApiError(400, "This product has no active variants", "VARIANT_NOT_FOUND");
  const variant = input.variantId ? product.variants.find((item) => String(item._id) === input.variantId && item.status === "active") : undefined;
  if (input.variantId && !variant) throw new ApiError(404, "Active product variant not found", "VARIANT_NOT_FOUND");
  if (!Number.isFinite(input.quantity) || input.quantity <= 0 || input.quantity > 1_000_000_000) throw new ApiError(400, "Quantity must be positive and within the supported limit", "INVALID_QUANTITY");
  if (input.direction === "in" && (!Number.isFinite(input.unitCost) || (input.unitCost ?? -1) < 0)) throw new ApiError(400, "A valid unit cost is required for stock received", "INVALID_UNIT_COST");
  if (input.idempotencyKey.length < 8 || input.idempotencyKey.length > 200) throw new ApiError(400, "Idempotency-Key must be 8 to 200 characters", "INVALID_IDEMPOTENCY_KEY");

  const normalized = { productId: input.productId, variantId: input.variantId ?? null, warehouseId: input.warehouseId, direction: input.direction, quantity: input.quantity, unitCost: input.direction === "in" ? input.unitCost : undefined, movementType: input.movementType, reason: input.reason, reference: input.reference ?? "", notes: input.notes ?? "" };
  const requestHash = stableHash(normalized);
  const idempotencyHash = stableHash({ businessId: input.businessId, key: input.idempotencyKey });
  const settings = await InventorySettings.findOne({ businessId: input.businessId }).lean();
  const allowNegativeStock = settings?.allowNegativeStock === true;
  let movement = await InventoryMovement.findOne({ businessId: input.businessId, idempotencyHash }).select("+idempotencyHash +requestHash");
  if (movement) {
    if (movement.requestHash !== requestHash) throw new ApiError(409, "This idempotency key was already used for a different stock operation", "IDEMPOTENCY_KEY_REUSED");
    if (movement.operationStatus === "posted") return { movement, duplicate: true };
    if (movement.operationStatus === "failed") throw new ApiError(409, "This stock operation previously failed; use a new idempotency key", "MOVEMENT_FAILED");
  } else {
    const openingStockKey = input.movementType === "opening_stock"
      ? `${input.productId}:${input.variantId ?? "base"}:${input.warehouseId}`
      : undefined;
    try {
      movement = await InventoryMovement.create({
        businessId: input.businessId, productId: input.productId,
        ...(variant ? { variantId: variant._id } : {}), warehouseId: input.warehouseId,
        ...(openingStockKey ? { openingStockKey } : {}),
        movementReference: `STK-${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}-${new mongoose.Types.ObjectId().toString().slice(-6).toUpperCase()}`,
        movementType: input.movementType, quantityChange: input.direction === "in" ? input.quantity : -input.quantity,
        unitCost: input.direction === "in" ? input.unitCost! : 0, totalValue: 0,
        reason: input.reason, reference: input.reference, notes: input.notes,
        idempotencyHash, requestHash, operationStatus: "pending", createdBy: input.actorId,
      });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      movement = await InventoryMovement.findOne({ businessId: input.businessId, idempotencyHash }).select("+idempotencyHash +requestHash");
      if (!movement && openingStockKey) throw new ApiError(409, "Opening stock has already been recorded for this product, variant, and warehouse", "OPENING_STOCK_ALREADY_RECORDED");
      if (!movement || movement.requestHash !== requestHash) throw new ApiError(409, "This idempotency key was already used", "IDEMPOTENCY_KEY_REUSED");
      if (movement.operationStatus === "posted") return { movement, duplicate: true };
      if (movement.operationStatus === "failed") throw new ApiError(409, "This stock operation previously failed; use a new idempotency key", "MOVEMENT_FAILED");
    }
  }

  const identity = { businessId: input.businessId, productId: input.productId, variantId: variant?._id ?? null, warehouseId: input.warehouseId };
  for (let attempt = 0; attempt < 25; attempt += 1) {
    let balance = await InventoryBalance.findOne(identity);
    if (!balance) {
      try { balance = await InventoryBalance.create({ ...identity, quantityOnHand: 0, averageCost: 0, inventoryValue: 0 }); }
      catch (error) { if ((error as { code?: number }).code !== 11000) throw error; balance = await InventoryBalance.findOne(identity); }
    }
    if (!balance) continue;
    const pending = await InventoryMovement.find({ ...identity, operationStatus: "pending" }).sort({ createdAt: 1 });
    for (const pendingMovement of pending) {
      const journal = balance.operationJournal.find((entry) => entry.operationId === String(pendingMovement._id));
      if (!journal) continue;
      pendingMovement.quantityBefore = journal.quantityBefore;
      pendingMovement.quantityAfter = journal.quantityAfter;
      pendingMovement.unitCost = journal.unitCost;
      pendingMovement.totalValue = journal.totalValue;
      pendingMovement.negativeStockOverride = journal.negativeStockOverride;
      pendingMovement.operationStatus = "posted";
      await pendingMovement.save();
      if (String(pendingMovement._id) === String(movement!._id)) return { movement: pendingMovement, duplicate: true };
    }
    const pendingIds = new Set(pending.map((pendingMovement) => String(pendingMovement._id)));
    const completedJournalIds = balance.operationJournal
      .map((entry) => entry.operationId)
      .filter((operationId) => !pendingIds.has(operationId));
    if (completedJournalIds.length) {
      await InventoryBalance.updateOne(
        { _id: balance._id },
        { $pull: { operationJournal: { operationId: { $in: completedJournalIds } } } },
      );
    }
    if (input.movementType === "opening_stock") {
      const priorMovement = await InventoryMovement.exists({
        ...identity,
        operationStatus: "posted",
        _id: { $ne: movement!._id },
      });
      if (priorMovement) {
        movement!.operationStatus = "failed";
        await movement!.save();
        throw new ApiError(409, "Opening stock must be the first movement for this product, variant, and warehouse", "OPENING_STOCK_NOT_FIRST");
      }
    }
    const quantityBefore = balance.quantityOnHand;
    let calculated: ReturnType<typeof calculateBalanceChange>;
    try { calculated = calculateBalanceChange({ quantityBefore, inventoryValue: balance.inventoryValue, averageCost: balance.averageCost, direction: input.direction, quantity: input.quantity, unitCost: input.unitCost, allowNegativeStock }); }
    catch (error) {
      movement!.operationStatus = "failed"; await movement!.save();
      throw error;
    }
    const { quantityAfter, unitCost, totalValue, inventoryValue, averageCost, negativeStockOverride } = calculated;
    const journalEntry = { operationId: String(movement._id), quantityBefore, quantityAfter, unitCost, totalValue, negativeStockOverride, createdAt: new Date() };
    const updated = await InventoryBalance.findOneAndUpdate(
      { _id: balance._id, version: balance.version, quantityOnHand: quantityBefore, "operationJournal.operationId": { $ne: String(movement._id) } },
      { $set: { quantityOnHand: quantityAfter, averageCost, inventoryValue }, $inc: { version: 1 }, $push: { operationJournal: journalEntry } },
      { new: true, includeResultMetadata: false },
    );
    if (!updated) continue;
    movement.quantityBefore = quantityBefore; movement.quantityAfter = quantityAfter;
    movement.unitCost = unitCost; movement.totalValue = totalValue; movement.negativeStockOverride = negativeStockOverride; movement.operationStatus = "posted";
    await movement.save();
    return { movement, balance: updated, duplicate: false };
  }
  throw new ApiError(503, "Inventory changed repeatedly. Retry this operation with the same Idempotency-Key.", "INVENTORY_BUSY");
}
