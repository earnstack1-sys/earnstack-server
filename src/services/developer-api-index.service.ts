import { ApiIntegration } from "../models/ApiIntegration.js";
import { ApiKey } from "../models/ApiKey.js";
import { ApiRateLimitCounter } from "../models/ApiRateLimitCounter.js";
import { ApiRequestLog } from "../models/ApiRequestLog.js";
import { WalletTransaction } from "../models/WalletTransaction.js";

export async function ensureDeveloperApiIndexes(): Promise<void> {
  await Promise.all([
    ApiIntegration.createIndexes(),
    ApiKey.createIndexes(),
    ApiRateLimitCounter.createIndexes(),
    ApiRequestLog.createIndexes(),
    WalletTransaction.createIndexes(),
  ]);
}
