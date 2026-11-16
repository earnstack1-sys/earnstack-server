import assert from "node:assert/strict";
import test from "node:test";
import { ApiIntegration } from "./ApiIntegration.js";
import { ApiKey } from "./ApiKey.js";
import { ApiRequestLog } from "./ApiRequestLog.js";
import { ApiRateLimitCounter } from "./ApiRateLimitCounter.js";
import { WalletTransaction } from "./WalletTransaction.js";

test("API keys have unique lookup prefixes and hidden hashed secrets", () => {
  assert.equal(ApiKey.schema.path("hashedSecret")?.options.select, false);
  assert.ok(ApiKey.schema.indexes().some(([keys, options]) => keys.keyPrefix === 1 && options?.unique === true));
  assert.ok(ApiKey.schema.indexes().some(([keys]) => keys.businessId === 1 && keys.createdAt === -1));
});

test("API integrations and request logs are business scoped", () => {
  assert.ok(ApiIntegration.schema.indexes().some(([keys]) => keys.businessId === 1 && keys.createdAt === -1));
  assert.ok(ApiRequestLog.schema.indexes().some(([keys]) => keys.businessId === 1 && keys.createdAt === -1));
  assert.ok(ApiRequestLog.schema.indexes().some(([keys, options]) => keys.expiresAt === 1 && options?.expireAfterSeconds === 0));
});

test("API rate-limit counters are unique per key and window and expire automatically", () => {
  assert.ok(ApiRateLimitCounter.schema.indexes().some(([keys, options]) =>
    keys.apiKeyId === 1 && keys.windowStart === 1 && options?.unique === true,
  ));
  assert.ok(ApiRateLimitCounter.schema.indexes().some(([keys, options]) =>
    keys.expiresAt === 1 && options?.expireAfterSeconds === 0,
  ));
});

test("cashback history is indexed by business, customer, and newest transaction", () => {
  assert.ok(WalletTransaction.schema.indexes().some(([keys]) =>
    keys.businessId === 1 && keys.customerId === 1 && keys.createdAt === -1,
  ));
});
