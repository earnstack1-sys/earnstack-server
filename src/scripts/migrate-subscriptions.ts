import mongoose from "mongoose";
import { DEFAULT_BUSINESS_MODULES } from "../config/business-module-registry.js";
import { OPTIONAL_SUBSCRIPTION_MODULES } from "../config/subscription-plans.js";
import { env } from "../config/env.js";
import { disableRetryableWrites } from "../config/mongo-uri.js";
import { AuthSession } from "../models/AuthSession.js";
import { Business } from "../models/Business.js";
import { BusinessPlanSubscription } from "../models/BusinessPlanSubscription.js";
import {
  SUBSCRIPTION_MIGRATION_VERSION,
  SubscriptionMigrationAudit,
  SubscriptionMigrationRun,
} from "../models/SubscriptionMigrationAudit.js";
import { SubscriptionAuditLog } from "../models/SubscriptionAuditLog.js";
import { startBusinessTrial } from "../services/subscription.service.js";

const apply = process.argv.includes("--apply");
const migrationTime = new Date();

function chooseModules(activeModules: readonly string[]): string[] {
  const optionalModules = new Set<string>(OPTIONAL_SUBSCRIPTION_MODULES);
  const valid = new Set(activeModules.filter((id) => optionalModules.has(id)));
  const selected: string[] = [];
  const add = (moduleId: string) => {
    if (selected.length >= 3 || selected.includes(moduleId)) return;
    if (moduleId === "online_store" && !selected.includes("products")) {
      if (selected.length > 1) return;
      selected.push("products");
    }
    if (valid.has(moduleId)) selected.push(moduleId);
  };
  for (const moduleId of [...valid].sort()) add(moduleId);
  for (const moduleId of [...OPTIONAL_SUBSCRIPTION_MODULES].sort()) add(moduleId);
  return selected.slice(0, 3);
}

async function countBusinessesMissingSubscriptions(): Promise<number> {
  const result = await Business.aggregate([
    { $lookup: {
      from: "businessplansubscriptions",
      localField: "_id",
      foreignField: "businessId",
      as: "subscription",
    } },
    { $match: { subscription: { $eq: [] } } },
    { $count: "count" },
  ]);
  return result[0]?.count ?? 0;
}

async function run(): Promise<void> {
  await mongoose.connect(disableRetryableWrites(env.MONGODB_URI), { retryWrites: false });
  const businessCount = await Business.countDocuments();
  const previousRun = await SubscriptionMigrationRun.findOne({ version: SUBSCRIPTION_MIGRATION_VERSION }).lean();
  if (!apply) {
    console.info(JSON.stringify({
      mode: "dry-run",
      migrationVersion: SUBSCRIPTION_MIGRATION_VERSION,
      businesses: businessCount,
      alreadyCompleted: previousRun?.status === "complete",
      sessionsWouldBeRevoked: previousRun?.status !== "complete",
    }, null, 2));
    return;
  }

  const { ensureSubscriptionIndexes } = await import("../services/subscription.service.js");
  await ensureSubscriptionIndexes();
  await SubscriptionMigrationRun.updateOne(
    { version: SUBSCRIPTION_MIGRATION_VERSION },
    { $set: { status: "running", migratedBusinesses: 0 } },
    { upsert: true },
  );
  let processed = 0;
  const cursor = Business.find().select("_id activeModules").lean().cursor({ batchSize: 200 });
  for await (const business of cursor) {
    const existing = await BusinessPlanSubscription.findOne({ businessId: business._id }).select("_id plan status").lean();
    if (existing) {
      await SubscriptionMigrationAudit.updateOne(
        { businessId: business._id, version: SUBSCRIPTION_MIGRATION_VERSION },
        { $setOnInsert: {
          businessId: business._id,
          version: SUBSCRIPTION_MIGRATION_VERSION,
          action: "subscription_preserved",
          selectedModules: [],
          migratedAt: migrationTime,
        } },
        { upsert: true },
      );
      processed += 1;
      continue;
    }
    const selectedModules = chooseModules(business.activeModules ?? []);
    const activeModules = [...new Set([...DEFAULT_BUSINESS_MODULES, ...selectedModules])];
    await Business.updateOne({ _id: business._id }, { $set: { activeModules } });
    const subscription = await startBusinessTrial(business._id, activeModules, migrationTime);
    await SubscriptionMigrationAudit.updateOne(
      { businessId: business._id, version: SUBSCRIPTION_MIGRATION_VERSION },
      { $setOnInsert: {
        businessId: business._id,
        version: SUBSCRIPTION_MIGRATION_VERSION,
        action: "trial_initialized",
        selectedModules: subscription.selectedModules,
        migratedAt: migrationTime,
      } },
      { upsert: true },
    );
    await SubscriptionAuditLog.create({
      businessId: business._id,
      eventType: "subscription_migrated",
      metadata: { migrationVersion: SUBSCRIPTION_MIGRATION_VERSION, selectedModules: subscription.selectedModules },
    });
    processed += 1;
    if (processed % 100 === 0) console.info(`Processed ${processed}/${businessCount} businesses`);
  }

  const missing = await countBusinessesMissingSubscriptions();
  if (missing > 0) throw new Error(`Migration incomplete: ${missing} businesses still have no subscription; sessions were not invalidated`);
  if (previousRun?.status !== "complete") {
    const revocationTime = new Date();
    const result = await AuthSession.updateMany({ revokedAt: { $exists: false } }, { $set: { revokedAt: revocationTime } });
    console.info(`Invalidated ${result.modifiedCount} existing authenticated sessions after subscription initialization.`);
  }
  await SubscriptionMigrationRun.updateOne(
    { version: SUBSCRIPTION_MIGRATION_VERSION },
    { $set: { status: "complete", migratedBusinesses: processed, completedAt: new Date() } },
  );
  console.info(`Subscription migration completed for ${processed} businesses.`);
}

try {
  await run();
} catch (error) {
  console.error("Subscription migration failed:", error);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
