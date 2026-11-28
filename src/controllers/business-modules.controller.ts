import type { Request, RequestHandler } from "express";
import { Business } from "../models/Business.js";
import {
  BUSINESS_MODULES,
  DEFAULT_BUSINESS_MODULES,
  getDashboardActiveModules,
  SYSTEM_MANAGED_BUSINESS_MODULES,
  findBusinessModule,
  recommendedBusinessModules,
} from "../config/business-module-registry.js";
import { ApiError } from "../utils/ApiError.js";
import { ensureStoreForBusiness } from "./store.controller.js";
import { getBusinessEntitlements } from "../services/subscription.service.js";

async function currentBusiness(req: Request) {
  if (!req.auth?.businessId)
    throw new ApiError(403, "A business account is required");
  const business = await Business.findOne()
    .where("_id")
    .equals(req.auth.businessId);
  if (!business) throw new ApiError(404, "Business not found");
  return business;
}

export const listBusinessModules: RequestHandler = async (req, res) => {
  const business = await currentBusiness(req);
  const entitlements = await getBusinessEntitlements(business._id);
  const active = new Set([
    ...(business.activeModules ?? []),
    ...DEFAULT_BUSINESS_MODULES,
    ...SYSTEM_MANAGED_BUSINESS_MODULES,
  ]);
  const recommended = new Set(
    business.recommendedModules?.length
      ? business.recommendedModules
      : recommendedBusinessModules(business.businessCategory),
  );
  const visibleModules = BUSINESS_MODULES.filter((module) => module.available || module.systemManaged);
  const visibleIds = new Set<string>(visibleModules.map((module) => module.id));
  res.json({
    modules: visibleModules.map((module) => ({
      ...module,
      active: active.has(module.id),
      entitled: entitlements.isFreeTrial || entitlements.entitledModules.includes(module.id),
      recommended: recommended.has(module.id),
      systemManaged: Boolean(module.systemManaged),
    })),
    activeModules: [...active].filter((id) => visibleIds.has(id)),
    dashboardModules: entitlements.isAccessActive ? getDashboardActiveModules([...active], entitlements.maxActiveOptionalModules, entitlements.isFreeTrial ? visibleModules.filter((module) => module.available && !module.systemManaged).map((module) => module.id) : entitlements.entitledModules).filter((id) => visibleIds.has(id)) : [],
    entitledModules: (entitlements.isFreeTrial ? visibleModules.filter((module) => module.available && !module.systemManaged).map((module) => module.id) : entitlements.entitledModules).filter((id) => visibleIds.has(id)),
    subscriptionStatus: entitlements.status,
    subscriptionPlan: entitlements.subscription.plan,
    selectedModules: entitlements.selectedModules,
    maxActiveOptionalModules: entitlements.maxActiveOptionalModules,
    remainingTrialDays: entitlements.subscription.plan === "free" && entitlements.status === "trialing" ? entitlements.remainingDays : null,
    recommendedModules: [...recommended],
  });
};

export const listAvailableBusinessModules: RequestHandler = async (
  req,
  res,
) => {
  const category = String(req.query.category ?? "");
  const recommended = new Set(recommendedBusinessModules(category));
  res.json({
    modules: BUSINESS_MODULES.filter((module) => module.available || module.systemManaged).map((module) => ({
      ...module,
      active: module.defaultEnabled || Boolean(module.systemManaged),
      recommended: recommended.has(module.id),
      systemManaged: Boolean(module.systemManaged),
    })),
  });
};

export const activateBusinessModule: RequestHandler = async (req, res) => {
  const business = await currentBusiness(req);
  const module = findBusinessModule(String(req.params.moduleId));
  if (!module || !module.available)
    throw new ApiError(404, "Not found", "NOT_FOUND");
  if (module.systemManaged)
    throw new ApiError(400, `${module.name} is included automatically for every business`);
  const entitlements = await getBusinessEntitlements(business._id);
  if (!entitlements.isAccessActive) throw new ApiError(402, "Your subscription has expired. Upgrade to restore access; your data remains saved.", "SUBSCRIPTION_EXPIRED");
  if (!entitlements.isFreeTrial && !entitlements.entitledModules.includes(module.id)) throw new ApiError(402, "This feature is not included in your current plan. Choose three plan modules or upgrade.", "MODULE_NOT_ENTITLED");
  const active = new Set([
    ...(business.activeModules ?? []),
    ...DEFAULT_BUSINESS_MODULES,
  ]);
  const pending = [...module.dependencies];
  const activatedDependencies: string[] = [];
  while (pending.length) {
    const dependencyId = pending.pop();
    if (!dependencyId || active.has(dependencyId)) continue;
    const dependency = findBusinessModule(dependencyId);
    if (dependency && !entitlements.entitledModules.includes(dependency.id)) {
      throw new ApiError(409, `This feature requires ${dependency.name}. Include both modules in your plan selection.`, "MODULE_DEPENDENCY_NOT_ENTITLED");
    }
    if (!dependency || !dependency.available || dependency.subscriptionRequirement)
      throw new ApiError(
        409,
        `This feature requires ${dependency?.name ?? dependencyId}, which cannot be activated automatically`,
      );
    active.add(dependency.id);
    activatedDependencies.push(dependency.id);
    pending.push(...dependency.dependencies);
  }
  const activeOptionalModules = BUSINESS_MODULES.filter(
    (item) => item.available && !item.defaultEnabled && !item.systemManaged && active.has(item.id) && entitlements.entitledModules.includes(item.id),
  );
  const addedOptionalModules = new Set(
    [module.id, ...activatedDependencies].filter((id) =>
      BUSINESS_MODULES.some((item) => item.id === id && item.available && !item.defaultEnabled && !item.systemManaged),
    ),
  );
  const resultingOptionalCount = activeOptionalModules.length
    + [...addedOptionalModules].filter((id) => !active.has(id)).length;
  const optionalLimit = entitlements.maxActiveOptionalModules;
  if (optionalLimit !== "all" && resultingOptionalCount > optionalLimit) {
    throw new ApiError(
      409,
      `Your plan allows ${optionalLimit} optional features active. Turn off an active feature before turning another on.`,
      "ACTIVE_MODULE_LIMIT_REACHED",
    );
  }
  const storeSetup = module.id === "online_store"
    ? await ensureStoreForBusiness(business)
    : undefined;
  active.add(module.id);
  business.activeModules = [...active];
  await business.save();
  res.json({
    activeModules: business.activeModules,
    module,
    ...(activatedDependencies.length ? { activatedDependencies } : {}),
    ...(storeSetup ? {
      store: {
        id: storeSetup.store._id,
        name: storeSetup.store.displayName,
        slug: storeSetup.store.slug,
        slugNotice: storeSetup.slugChanged
          ? `The name-based URL was already taken, so your store URL is ${storeSetup.store.slug}. You can change it in Store settings.`
          : undefined,
      },
    } : {}),
  });
};

export const deactivateBusinessModule: RequestHandler = async (req, res) => {
  const business = await currentBusiness(req);
  const module = findBusinessModule(String(req.params.moduleId));
  if (!module || !module.available) throw new ApiError(404, "Not found", "NOT_FOUND");
  if (module.systemManaged)
    throw new ApiError(400, "Customer Management is included automatically for every business");
  if (module.defaultEnabled)
    throw new ApiError(400, "This feature is included for every business");
  const active = new Set(business.activeModules ?? DEFAULT_BUSINESS_MODULES);
  const dependents = BUSINESS_MODULES.filter(
    (item) => active.has(item.id) && item.dependencies.includes(module.id),
  );
  if (dependents.length)
    throw new ApiError(
      409,
      `Deactivate dependent features first: ${dependents.map((item) => item.name).join(", ")}`,
    );
  active.delete(module.id);
  business.activeModules = [...active];
  await business.save();
  res.json({ activeModules: business.activeModules, preservedData: true });
};
