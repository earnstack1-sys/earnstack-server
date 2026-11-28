import { app } from "./app.js";
import { connectDatabase, disconnectDatabase } from "./config/database.js";
import { env } from "./config/env.js";
import { logger } from "./config/logger.js";
import { processScheduledCampaigns } from "./services/campaign.service.js";
import { processInvoiceReminders } from "./services/invoice-reminder.service.js";
import { ensureInventoryIndexes } from "./services/inventory-index.service.js";
import { ensureFinanceIndexes } from "./services/finance-index.service.js";
import { ensurePaymentFoundation } from "./services/payments-index.service.js";
import { ensureCampaignIndexes } from "./services/campaign.service.js";
import { ensureBusinessModuleDefaults } from "./services/business-modules.service.js";
import { ensureDeveloperApiIndexes } from "./services/developer-api-index.service.js";
import { ensureBusinessIntelligenceIndexes } from "./modules/business-intelligence/business-intelligence.controller.js";
import { ensureSubscriptionIndexes } from "./services/subscription.service.js";
import { ensureGoogleAuthIndexes } from "./services/google-auth-index.service.js";
import { ensureAuthSecurityIndexes } from "./services/auth-security-index.service.js";

let shuttingDown = false;
try {
  await connectDatabase();
  await ensureInventoryIndexes();
  await ensureFinanceIndexes();
  await ensurePaymentFoundation();
  await ensureCampaignIndexes();
  await ensureBusinessModuleDefaults();
  await ensureDeveloperApiIndexes();
  await ensureBusinessIntelligenceIndexes();
  await ensureSubscriptionIndexes();
  await ensureGoogleAuthIndexes();
  await ensureAuthSecurityIndexes();
} catch (error) {
  logger.fatal({ err: error }, "Failed to connect to MongoDB");
  process.exit(1);
}

const server = app.listen(env.PORT, () => {
  logger.info(
    { port: env.PORT, environment: env.NODE_ENV },
    "EarnStack API listening",
  );
});
const campaignSchedulePoller = setInterval(() => {
  void processScheduledCampaigns().catch((error) =>
    logger.error({ err: error }, "Scheduled campaign poll failed"),
  );
}, 30_000);
campaignSchedulePoller.unref();
const invoiceReminderPoller = setInterval(() => {
  void processInvoiceReminders().catch((error) =>
    logger.error({ err: error }, "Invoice reminder poll failed"),
  );
}, 60 * 60_000);
invoiceReminderPoller.unref();

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "Shutting down API server");
  clearInterval(campaignSchedulePoller);
  clearInterval(invoiceReminderPoller);
  server.close(async (error) => {
    if (error) logger.error({ err: error }, "HTTP server shutdown failed");
    try {
      await disconnectDatabase();
      process.exit(error ? 1 : 0);
    } catch (disconnectError) {
      logger.error({ err: disconnectError }, "MongoDB shutdown failed");
      process.exit(1);
    }
  });
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
