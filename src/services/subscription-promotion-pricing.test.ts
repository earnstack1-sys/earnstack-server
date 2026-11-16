import assert from "node:assert/strict";
import test from "node:test";
import { calculatePromotionalPrice } from "./subscription-promotion-pricing.js";

test("calculates fixed prices and discounts for each billing period", () => {
  const promotion = {
    fixedPrices: {},
    discountRules: [
      { plan: "basic" as const, billingPeriod: "monthly" as const, type: "percentage" as const, value: 20 },
      { plan: "business" as const, billingPeriod: "quarterly" as const, type: "fixed_amount" as const, value: 2500 },
      { plan: "business" as const, billingPeriod: "yearly" as const, type: "fixed_price" as const, value: 30_000 },
    ],
  };
  assert.equal(calculatePromotionalPrice(promotion, "basic", "monthly", 3000), 2400);
  assert.equal(calculatePromotionalPrice(promotion, "business", "quarterly", 12_000), 9500);
  assert.equal(calculatePromotionalPrice(promotion, "business", "yearly", 50_000), 30_000);
  assert.equal(calculatePromotionalPrice(promotion, "basic", "yearly", 30_000), undefined);
});

test("preserves legacy yearly campaign prices", () => {
  assert.equal(
    calculatePromotionalPrice({ discountRules: [], fixedPrices: { basic: 20_000 } }, "basic", "yearly", 30_000),
    20_000,
  );
  assert.equal(
    calculatePromotionalPrice({ discountRules: [], fixedPrices: { basic: 20_000 } }, "basic", "monthly", 3000),
    undefined,
  );
});
