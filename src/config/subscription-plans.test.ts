import assert from "node:assert/strict";
import test from "node:test";
import {
  CORE_SUBSCRIPTION_MODULES,
  FREE_TRIAL_DAYS,
  OPTIONAL_SUBSCRIPTION_MODULES,
  SUBSCRIPTION_PLANS,
  addCalendarPeriod,
  getPlanEntitledModules,
  getFreeTrialEndDate,
  getPrice,
  selectInitialTrialModules,
  validatePlanModules,
} from "./subscription-plans.js";
import {
  DEFAULT_BUSINESS_MODULES,
  getDashboardActiveModules,
  SYSTEM_MANAGED_BUSINESS_MODULES,
} from "./business-module-registry.js";
import { effectiveSubscriptionStatus, getCustomerLimit, getStaffLimit } from "../services/subscription.service.js";

test("CRM customer allowances follow the fixed plan limits", () => {
  assert.equal(getCustomerLimit("free"), 20);
  assert.equal(getCustomerLimit("basic"), 100);
  assert.equal(getCustomerLimit("business"), null);
});

test("staff allowances follow the fixed plan limits and Team is system-managed", () => {
  assert.equal(getStaffLimit("free"), 10);
  assert.equal(getStaffLimit("basic"), 50);
  assert.equal(getStaffLimit("business"), null);
  assert.ok(SYSTEM_MANAGED_BUSINESS_MODULES.includes("team"));
  assert.ok(!OPTIONAL_SUBSCRIPTION_MODULES.includes("team"));
});

test("defines one EarnStack price for each billing period", () => {
  assert.deepEqual(SUBSCRIPTION_PLANS.basic.prices, {
    monthly: 3_000,
    quarterly: 8_000,
    semiannual: 13_000,
    yearly: 30_000,
  });
  assert.equal(SUBSCRIPTION_PLANS.basic.name, "EarnStack");
  assert.equal(getPrice("basic", "yearly"), 30_000);
});

test("the current catalog has three default features and no optional feature selection", () => {
  assert.deepEqual(DEFAULT_BUSINESS_MODULES, ["cashback", "invoices", "marketing"]);
  assert.deepEqual(OPTIONAL_SUBSCRIPTION_MODULES, []);
  assert.deepEqual(validatePlanModules("basic", []), []);
  assert.throws(() => validatePlanModules("basic", ["inventory"]));
});

test("trial and paid subscriptions include the three features and built-in Customer and Team tools", () => {
  const included = [...CORE_SUBSCRIPTION_MODULES, ...SYSTEM_MANAGED_BUSINESS_MODULES];
  assert.deepEqual(
    getPlanEntitledModules("business", ["inventory", "finance"]),
    included,
  );
  assert.deepEqual(getPlanEntitledModules("basic", []), included);
  assert.deepEqual(selectInitialTrialModules(["cashback", "invoices", "marketing"]), []);
});

test("free trial access expires at its 30-day end date", () => {
  const trialEndsAt = new Date("2026-12-01T00:00:00.000Z");
  assert.equal(effectiveSubscriptionStatus({ plan: "free", status: "trialing", trialEndsAt }, new Date("2026-11-30T23:59:59.999Z")), "trialing");
  assert.equal(effectiveSubscriptionStatus({ plan: "free", status: "trialing", trialEndsAt }, trialEndsAt), "expired");
});

test("dashboard shows the three features and always included Customer and Team tools", () => {
  const active = getDashboardActiveModules([
    ...DEFAULT_BUSINESS_MODULES,
    "crm",
    "team",
    "inventory",
  ]);
  assert.equal(active.length, 5);
  assert.ok(CORE_SUBSCRIPTION_MODULES.every((module) => active.includes(module)));
  assert.ok(active.includes("crm"));
  assert.ok(active.includes("team"));
  assert.ok(!active.includes("inventory"));
});

test("new free trials last exactly 30 calendar days", () => {
  assert.equal(FREE_TRIAL_DAYS, 30);
  assert.equal(
    getFreeTrialEndDate(new Date("2026-11-10T16:00:00.000Z")).toISOString(),
    "2026-12-10T16:00:00.000Z",
  );
});

test("adds calendar billing periods without overflowing month ends", () => {
  assert.equal(
    addCalendarPeriod(new Date("2025-01-31T12:00:00.000Z"), "monthly").toISOString(),
    "2025-02-28T12:00:00.000Z",
  );
  assert.equal(
    addCalendarPeriod(new Date("2024-01-31T12:00:00.000Z"), "monthly").toISOString(),
    "2024-02-29T12:00:00.000Z",
  );
  assert.equal(
    addCalendarPeriod(new Date("2025-10-31T12:00:00.000Z"), "quarterly").toISOString(),
    "2026-01-31T12:00:00.000Z",
  );
});
