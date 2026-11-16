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

test("defines the published Basic and Business prices", () => {
  assert.deepEqual(SUBSCRIPTION_PLANS.basic.prices, {
    monthly: 3_000,
    quarterly: 8_000,
    yearly: 30_000,
  });
  assert.deepEqual(SUBSCRIPTION_PLANS.business.prices, {
    monthly: 5_000,
    quarterly: 12_000,
    yearly: 50_000,
  });
  assert.equal(getPrice("basic", "yearly"), 30_000);
  assert.equal(getPrice("business", "yearly"), 50_000);
});

test("limits Free and Basic selections to exactly three valid optional modules", () => {
  const selected = OPTIONAL_SUBSCRIPTION_MODULES.slice(0, 3);
  assert.equal(validatePlanModules("free", selected).length, 3);
  assert.equal(validatePlanModules("basic", selected).length, 3);
  assert.throws(() => validatePlanModules("basic", selected.slice(0, 2)));
  const duplicate = selected[0];
  assert.ok(duplicate);
  assert.throws(() => validatePlanModules("basic", [...selected, duplicate]));
  assert.ok(selected.every((module) => !CORE_SUBSCRIPTION_MODULES.includes(module)));
  assert.ok(selected.every((module) => !SYSTEM_MANAGED_BUSINESS_MODULES.includes(module as typeof SYSTEM_MANAGED_BUSINESS_MODULES[number])));
  assert.deepEqual(DEFAULT_BUSINESS_MODULES, ["cashback", "invoices"]);
});

test("requires optional module dependencies to be included in the plan selection", () => {
  assert.throws(() => validatePlanModules("basic", ["online_store", "crm", "finance"]));
  assert.deepEqual(
    validatePlanModules("basic", ["products", "online_store", "finance"]),
    ["products", "online_store", "finance"],
  );
  assert.throws(() => validatePlanModules("basic", ["products", "online_store", "crm"]));
});

test("Business entitles every optional module while Basic only entitles selected modules", () => {
  assert.deepEqual(
    getPlanEntitledModules("business", []),
    [...CORE_SUBSCRIPTION_MODULES, ...SYSTEM_MANAGED_BUSINESS_MODULES, ...OPTIONAL_SUBSCRIPTION_MODULES],
  );
  const selected = OPTIONAL_SUBSCRIPTION_MODULES.slice(0, 3);
  assert.deepEqual(
    getPlanEntitledModules("basic", selected),
    [...CORE_SUBSCRIPTION_MODULES, ...SYSTEM_MANAGED_BUSINESS_MODULES, ...selected],
  );
});

test("trial module selection always produces exactly three optional modules", () => {
  const selected = selectInitialTrialModules(["cashback", "invoices", "crm"]);
  assert.equal(selected.length, 3);
  assert.ok(!selected.includes("crm"));
});

test("free trial access expires at its 30-day end date", () => {
  const trialEndsAt = new Date("2026-12-01T00:00:00.000Z");
  assert.equal(effectiveSubscriptionStatus({ plan: "free", status: "trialing", trialEndsAt }, new Date("2026-11-30T23:59:59.999Z")), "trialing");
  assert.equal(effectiveSubscriptionStatus({ plan: "free", status: "trialing", trialEndsAt }, trialEndsAt), "expired");
});

test("legacy subscriptions keep CRM access without counting it as an optional selection", () => {
  const selected = OPTIONAL_SUBSCRIPTION_MODULES.slice(0, 2);
  const entitled = getPlanEntitledModules("free", ["crm", ...selected]);
  assert.ok(entitled.includes("crm"));
  assert.ok(selected.every((module) => entitled.includes(module)));
  assert.equal(entitled.filter((module) => OPTIONAL_SUBSCRIPTION_MODULES.includes(module)).length, 2);
});

test("dashboard active modules include CRM and Team without counting them as selectable features", () => {
  const active = getDashboardActiveModules([
    "cashback",
    "invoices",
    "crm",
    ...OPTIONAL_SUBSCRIPTION_MODULES,
  ]);
  assert.equal(active.length, 7);
  assert.ok(CORE_SUBSCRIPTION_MODULES.every((module) => active.includes(module)));
  assert.ok(active.includes("crm"));
  assert.ok(active.includes("team"));
  assert.equal(active.filter((module) => OPTIONAL_SUBSCRIPTION_MODULES.includes(module)).length, 3);
});

test("trial workspaces can activate every available feature while Basic is limited to its three entitlements", () => {
  const active = [...CORE_SUBSCRIPTION_MODULES, ...SYSTEM_MANAGED_BUSINESS_MODULES, ...OPTIONAL_SUBSCRIPTION_MODULES];
  const trial = getDashboardActiveModules(active, "all", active);
  assert.equal(trial.filter((module) => OPTIONAL_SUBSCRIPTION_MODULES.includes(module)).length, OPTIONAL_SUBSCRIPTION_MODULES.length);

  const basicEntitlements = [...CORE_SUBSCRIPTION_MODULES, ...SYSTEM_MANAGED_BUSINESS_MODULES, ...OPTIONAL_SUBSCRIPTION_MODULES.slice(0, 3)];
  const basic = getDashboardActiveModules(active, 3, basicEntitlements);
  assert.equal(basic.filter((module) => OPTIONAL_SUBSCRIPTION_MODULES.includes(module)).length, 3);
  assert.ok(basicEntitlements.includes("cashback"));
  assert.ok(basicEntitlements.includes("invoices"));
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
