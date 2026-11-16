import {
  BUSINESS_MODULES,
  DEFAULT_BUSINESS_MODULES,
  SYSTEM_MANAGED_BUSINESS_MODULES,
  type BusinessModuleDefinition,
} from "./business-module-registry.js";

export type PaidPlan = "basic" | "business";
export type SubscriptionPlanKey = "free" | PaidPlan;
export type BillingPeriod = "monthly" | "quarterly" | "yearly";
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
    description: "Explore EarnStack with your core tools and three modules of your choice.",
    prices: {},
    optionalModuleLimit: 3,
  },
  basic: {
    name: "Basic",
    description: "The essential operations for running your business.",
    prices: { monthly: 3_000, quarterly: 8_000, yearly: 30_000 },
    optionalModuleLimit: 3,
  },
  business: {
    name: "Business",
    description: "The complete EarnStack business management experience.",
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
  if (selected.length !== modules.length) throw new Error("One or more selected modules are unavailable");
  if (plan !== "business" && selected.length !== 3) throw new Error(`${SUBSCRIPTION_PLANS[plan].name} requires exactly three optional modules`);
  validateModuleDependencies(selected);
  return selected;
}

export function getPlanEntitledModules(plan: SubscriptionPlanKey, selectedModules: readonly string[]): string[] {
  const systemModules = [...SYSTEM_MANAGED_BUSINESS_MODULES];
  if (plan === "business") return [...CORE_SUBSCRIPTION_MODULES, ...systemModules, ...OPTIONAL_SUBSCRIPTION_MODULES];
  const legacySystemSelection = selectedModules.some((module) =>
    (SYSTEM_MANAGED_BUSINESS_MODULES as readonly string[]).includes(module),
  );
  let selected: string[];
  if (legacySystemSelection) {
    selected = normalizeSelectedModules(selectedModules);
    const legacySystemCount = selectedModules.length - selected.length;
    if (legacySystemCount !== 1 || selectedModules.length !== 3 || selected.length !== 2) {
      throw new Error("Stored module selection is invalid");
    }
    validateModuleDependencies(selected);
  } else {
    selected = validatePlanModules(plan, selectedModules);
  }
  return [...CORE_SUBSCRIPTION_MODULES, ...systemModules, ...selected];
}

export function getPrice(plan: PaidPlan, billingPeriod: BillingPeriod): number {
  const price = SUBSCRIPTION_PLANS[plan].prices[billingPeriod];
  if (price === undefined) throw new Error("This plan and billing period are not available");
  return price;
}

export function addCalendarPeriod(start: Date, period: BillingPeriod): Date {
  const months = period === "monthly" ? 1 : period === "quarterly" ? 3 : 12;
  const targetMonth = start.getUTCMonth() + months;
  const end = new Date(Date.UTC(start.getUTCFullYear(), targetMonth, 1, start.getUTCHours(), start.getUTCMinutes(), start.getUTCSeconds(), start.getUTCMilliseconds()));
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(start.getUTCDate(), lastDay));
  return end;
}

export function selectInitialTrialModules(activeModules: readonly string[]): string[] {
  const available = new Set(normalizeSelectedModules(activeModules));
  const selected = new Set<string>();
  const moduleMap = new Map<string, BusinessModuleDefinition>(BUSINESS_MODULES.map((module) => [module.id, module]));
  for (const id of [...available].sort()) {
    const optionalModules = new Set<string>(OPTIONAL_SUBSCRIPTION_MODULES);
    const required = new Set([id, ...(moduleMap.get(id)?.dependencies ?? [])].filter((dependency) => optionalModules.has(dependency)));
    if (selected.size + [...required].filter((dependency) => !selected.has(dependency)).length <= 3) {
      for (const dependency of required) selected.add(dependency);
    }
  }
  for (const id of [...OPTIONAL_SUBSCRIPTION_MODULES].sort()) {
    if (selected.size >= 3) break;
    selected.add(id);
  }
  return [...selected].slice(0, 3);
}
