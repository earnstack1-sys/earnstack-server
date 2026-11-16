import type { BillingPeriod, PaidPlan } from "../config/subscription-plans.js";

export type SubscriptionDiscountRule = {
  plan: PaidPlan;
  billingPeriod: BillingPeriod;
  type: "fixed_price" | "percentage" | "fixed_amount";
  value: number;
};

export function calculatePromotionalPrice(
  promotion: {
    discountRules?: SubscriptionDiscountRule[];
    fixedPrices: Partial<Record<PaidPlan, number>>;
  },
  plan: PaidPlan,
  billingPeriod: BillingPeriod,
  originalAmount: number,
): number | undefined {
  const rule = promotion.discountRules?.find((item) => item.plan === plan && item.billingPeriod === billingPeriod);
  if (!rule) return billingPeriod === "yearly" ? promotion.fixedPrices[plan] : undefined;
  if (rule.type === "fixed_price") return rule.value;
  if (rule.type === "percentage") return Math.round(originalAmount * (1 - rule.value / 100));
  return originalAmount - rule.value;
}
