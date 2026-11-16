import assert from "node:assert/strict";
import test from "node:test";
import { ApiError } from "../utils/ApiError.js";
import { calculateBalanceChange } from "./inventory.service.js";

test("stock receipt records cost and weighted average valuation", () => {
  const first = calculateBalanceChange({ quantityBefore: 0, inventoryValue: 0, averageCost: 0, direction: "in", quantity: 10, unitCost: 5, allowNegativeStock: false });
  assert.deepEqual([first.quantityAfter, first.inventoryValue, first.averageCost, first.totalValue], [10, 50, 5, 50]);
  const second = calculateBalanceChange({ quantityBefore: first.quantityAfter, inventoryValue: first.inventoryValue, averageCost: first.averageCost, direction: "in", quantity: 10, unitCost: 7, allowNegativeStock: false });
  assert.deepEqual([second.quantityAfter, second.inventoryValue, second.averageCost, second.totalValue], [20, 120, 6, 70]);
});

test("stock issue uses a cost snapshot and reduces stock valuation", () => {
  const result = calculateBalanceChange({ quantityBefore: 20, inventoryValue: 120, averageCost: 6, direction: "out", quantity: 5, allowNegativeStock: false });
  assert.deepEqual([result.quantityAfter, result.inventoryValue, result.averageCost, result.unitCost, result.totalValue], [15, 90, 6, 6, 30]);
});

test("stock cannot go negative unless a business explicitly enables it", () => {
  assert.throws(() => calculateBalanceChange({ quantityBefore: 0, inventoryValue: 0, averageCost: 0, direction: "out", quantity: 1, allowNegativeStock: false }), (error: unknown) => error instanceof ApiError && error.code === "INSUFFICIENT_STOCK");
  const result = calculateBalanceChange({ quantityBefore: 0, inventoryValue: 0, averageCost: 0, direction: "out", quantity: 2, allowNegativeStock: true });
  assert.equal(result.quantityAfter, -2);
  assert.equal(result.negativeStockOverride, true);
});

test("receipts first cover a negative-stock deficit before restoring value", () => {
  const result = calculateBalanceChange({ quantityBefore: -2, inventoryValue: 0, averageCost: 0, direction: "in", quantity: 5, unitCost: 4, allowNegativeStock: true });
  assert.deepEqual([result.quantityAfter, result.inventoryValue, result.averageCost, result.totalValue], [3, 12, 4, 20]);
});
