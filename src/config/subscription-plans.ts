import {
  BUSINESS_MODULES,
  DEFAULT_BUSINESS_MODULES,
  SYSTEM_MANAGED_BUSINESS_MODULES,
  type BusinessModuleDefinition,
} from "./business-module-registry.js";

export type PaidPlan = "basic" | "business";
export type SubscriptionPlanKey = "free" | PaidPlan;
export type BillingPeriod = "monthly" | "quarterly" | "semiannual" | "yearly";
export const FREE_TRIAL_DAYS = 30;

export function getFreeTrialEndDate(startedAt: Date): Date {
  const endDate = new Date(startedAt);
  endDate.setUTCDate(endDate.getUTCDate() + FREE_TRIAL_DAYS);
  return endDate;
}

export const CORE_SUBSCRIPTION_MODULES = [...DEFAULT_BUSINESS_MODULES] as string[];
export const OPTIONAL_SUBSCRIPTION_MODULES: string[] = BUSINESS_MODULES
  .filter((module) =>
    module.available
    && !module.systemManaged
    && !new Set(CORE_SUBSCRIPTION_MODULES).has(module.id),
  )
  .map((module) => module.id);

export const SUBSCRIPTION_PLANS: Record<SubscriptionPlanKey, {
  name: string;
  description: string;
  prices: Partial<Record<BillingPeriod, number>>;
  optionalModuleLimit: number | "all";
}> = {
  free: {
    name: "Free trial",
    description: "Try Cashback, Invoicing, and Marketing free for 30 days, with customer and team management included.",
    prices: {},
    optionalModuleLimit: "all",
  },
  basic: {
    name: "EarnStack",
    description: "Cashback, invoicing and marketing, with customer and team management included.",
    prices: { monthly: 3_000, quarterly: 8_000, semiannual: 13_000, yearly: 30_000 },
    optionalModuleLimit: "all",
  },
  business: {
    // Retained for existing subscription records and payment verification.
    name: "EarnStack",
    description: "Legacy subscription record.",
    prices: { monthly: 5_000, quarterly: 12_000, yearly: 50_000 },
    optionalModuleLimit: "all",
  },
};

export function normalizeSelectedModules(modules: readonly string[]): string[] {
  const optionalModules = new Set<string>(OPTIONAL_SUBSCRIPTION_MODULES);
  return [...new Set(modules.filter((module) => optionalModules.has(module)))];
}

function validateModuleDependencies(selected: readonly string[]): void {
  const selectedWithCore = new Set([
    ...CORE_SUBSCRIPTION_MODULES,
    ...SYSTEM_MANAGED_BUSINESS_MODULES,
    ...selected,
  ]);
  const moduleMap = new Map<string, BusinessModuleDefinition>(BUSINESS_MODULES.map((module) => [module.id, module]));
  for (const moduleId of selected) {
    const pending = [...(moduleMap.get(moduleId)?.dependencies ?? [])];
    while (pending.length) {
      const dependency = pending.pop();
      if (!dependency || selectedWithCore.has(dependency)) continue;
      throw new Error(`${moduleMap.get(moduleId)?.name ?? moduleId} also requires ${moduleMap.get(dependency)?.name ?? dependency}`);
    }
  }
}

export function validatePlanModules(plan: SubscriptionPlanKey, modules: readonly string[]): string[] {
  const selected = normalizeSelectedModules(modules);
  if (selected.length !== modules.length || modules.length > 0) throw new Error("Feature selection is not required for the EarnStack subscription");
  validateModuleDependencies(selected);
  return selected;
}

export function getPlanEntitledModules(plan: SubscriptionPlanKey, selectedModules: readonly string[]): string[] {
  void plan;
  void selectedModules;
  return [...CORE_SUBSCRIPTION_MODULES, ...SYSTEM_MANAGED_BUSINESS_MODULES];
}

export function getPrice(plan: PaidPlan, billingPeriod: BillingPeriod): number {
  const price = SUBSCRIPTION_PLANS[plan].prices[billingPeriod];
  if (price === undefined) throw new Error("This plan and billing period are not available");
  return price;
}

export function addCalendarPeriod(start: Date, period: BillingPeriod): Date {
  const months = period === "monthly" ? 1 : period === "quarterly" ? 3 : period === "semiannual" ? 6 : 12;
  const targetMonth = start.getUTCMonth() + months;
  const end = new Date(Date.UTC(start.getUTCFullYear(), targetMonth, 1, start.getUTCHours(), start.getUTCMinutes(), start.getUTCSeconds(), start.getUTCMilliseconds()));
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(start.getUTCDate(), lastDay));
  return end;
}

export function selectInitialTrialModules(activeModules: readonly string[]): string[] {
  void activeModules;
  return [];
}
