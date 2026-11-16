import assert from "node:assert/strict";
import test from "node:test";
import { Store } from "./Store.js";
import { StoreDiscountRedemption } from "./StoreDiscountRedemption.js";
import { StoreOrder } from "./StoreOrder.js";

test("stores are unique per business and slug", () => {
  const indexes = Store.schema.indexes();
  assert.ok(indexes.some(([keys, options]) => keys.businessId === 1 && options?.unique === true));
  assert.ok(indexes.some(([keys, options]) => keys.slug === 1 && options?.unique === true));
});

test("store orders scope idempotency keys to a business", () => {
  assert.ok(StoreOrder.schema.indexes().some(([keys, options]) =>
    keys.businessId === 1 && keys.idempotencyHash === 1 && options?.unique === true,
  ));
});

test("discount redemptions prevent concurrent use beyond each customer's limit", () => {
  assert.ok(StoreDiscountRedemption.schema.indexes().some(([keys, options]) =>
    keys.discountId === 1
      && keys.customerEmailHash === 1
      && keys.usageIndex === 1
      && options?.unique === true,
  ));
});
