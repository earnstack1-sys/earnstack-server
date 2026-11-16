import assert from "node:assert/strict";
import test from "node:test";
import { calculateCashbackAmount } from "./wallet-transaction.service.js";

test("flat cashback uses the configured business percentage", () => {
  assert.equal(calculateCashbackAmount(2500, "flat", 4), 100);
});

test("range cashback includes both configured boundaries and stops at the matching range", () => {
  const ranges = [
    { min: 0, max: 1000, percent: 2 },
    { min: 1001, max: 5000, percent: 5 },
  ];
  assert.equal(calculateCashbackAmount(1000, "range", undefined, ranges), 20);
  assert.equal(calculateCashbackAmount(1001, "range", undefined, ranges), 50.05);
  assert.equal(calculateCashbackAmount(5001, "range", undefined, ranges), 0);
});

test("flat cashback without a configured percentage earns zero", () => {
  assert.equal(calculateCashbackAmount(500, "flat"), 0);
});
