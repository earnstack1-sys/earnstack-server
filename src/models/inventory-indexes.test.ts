import assert from "node:assert/strict";
import test from "node:test";
import { Product } from "./Product.js";
import { ProductCategory } from "./ProductCategory.js";
import { InventoryBalance } from "./InventoryBalance.js";
import { InventoryMovement } from "./InventoryMovement.js";
import { Warehouse } from "./Warehouse.js";

test("product SKU and barcode uniqueness uses one multikey identifier index", () => {
  const uniqueIndexes = Product.schema.indexes().filter(([, options]) => options.unique);
  assert.ok(uniqueIndexes.some(([keys]) => keys.businessId === 1 && keys.identifierKeys === 1));
  assert.equal(uniqueIndexes.some(([keys]) => keys.skuKeys === 1 || keys.barcodeKeys === 1), false);
});

test("stock balance is unique per business, product, variant, and warehouse", () => {
  assert.ok(InventoryBalance.schema.indexes().some(([keys, options]) => options.unique && keys.businessId === 1 && keys.productId === 1 && keys.variantId === 1 && keys.warehouseId === 1));
});

test("movement idempotency is unique within each business", () => {
  assert.ok(InventoryMovement.schema.indexes().some(([keys, options]) => options.unique && keys.businessId === 1 && keys.idempotencyHash === 1));
  assert.ok(InventoryMovement.schema.indexes().some(([keys, options]) => options.unique && keys.businessId === 1 && keys.openingStockKey === 1 && options.partialFilterExpression));
});

test("category and warehouse uniqueness is business-scoped", () => {
  assert.ok(ProductCategory.schema.indexes().some(([keys, options]) => options.unique && keys.businessId === 1 && keys.name === 1));
  assert.ok(Warehouse.schema.indexes().some(([keys, options]) => options.unique && keys.businessId === 1 && keys.code === 1));
});
