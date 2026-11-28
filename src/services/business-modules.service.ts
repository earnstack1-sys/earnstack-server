import { Business } from "../models/Business.js";
import {
  BUSINESS_MODULES,
  DEFAULT_BUSINESS_MODULES,
  recommendedBusinessModules,
} from "../config/business-module-registry.js";

/** Additive migration: preserve every feature that existed before module controls were introduced. */
export async function ensureBusinessModuleDefaults(): Promise<void> {
  const preservedModuleIds = [
    ...DEFAULT_BUSINESS_MODULES,
    "crm",
    "team",
  ];
  const legacyModules = BUSINESS_MODULES.filter(
    (module) => module.available && !module.systemManaged,
  ).map((module) => module.id);
  await Business.collection.updateMany(
    { activeModules: { $exists: false } },
    {
      $set: {
        activeModules: legacyModules,
        recommendedModules: [],
        onboardingStatus: "completed",
      },
    },
  );
  await Business.updateMany(
    { activeModules: { $exists: true } },
    { $addToSet: { activeModules: { $each: [...DEFAULT_BUSINESS_MODULES] } } },
  );
  // Deactivate hidden modules while preserving all of their business records.
  await Business.updateMany(
    { activeModules: { $exists: true } },
    { $pull: { activeModules: { $nin: preservedModuleIds } } },
  );
  const businesses = await Business.collection
    .find(
      {
        $or: [
          { recommendedModules: { $exists: false } },
          { recommendedModules: { $size: 0 } },
        ],
      },
      { projection: { businessCategory: 1 } },
    )
    .toArray();
  await Promise.all(
    businesses.map((business) =>
      Business.collection.updateOne(
        { _id: business._id },
        {
          $set: {
            recommendedModules: recommendedBusinessModules(
              String(business.businessCategory ?? ""),
            ),
          },
        },
      ),
    ),
  );
}
