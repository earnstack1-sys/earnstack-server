import { Campaign } from "../models/Campaign.js";
import { CampaignRecipient } from "../models/CampaignRecipient.js";
import { CampaignLog } from "../models/CampaignLog.js";
import { Business } from "../models/Business.js";
import { BusinessMarketingIntegration } from "../models/BusinessMarketingIntegration.js";
import { User, UserRole } from "../models/User.js";
import { decryptProviderCredential } from "./marketing-integration.service.js";
import { logger } from "../config/logger.js";
import { env } from "../config/env.js";

export async function ensureCampaignIndexes(): Promise<void> {
  await Promise.all([Campaign.createIndexes(), CampaignRecipient.createIndexes(), CampaignLog.createIndexes(), BusinessMarketingIntegration.createIndexes()]);
}

const activeCampaigns = new Set<string>();

async function sendCampaignEmail(input: {
  apiKey: string;
  from: string;
  replyTo?: string;
  to: string;
  subject: string;
  html: string;
}): Promise<string | undefined> {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${input.apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: input.from, ...(input.replyTo ? { reply_to: input.replyTo } : {}), to: [input.to], subject: input.subject, html: input.html }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Campaign email provider rejected the message (HTTP ${response.status})`);
  const result = await response.json() as { id?: unknown };
  return typeof result.id === "string" ? result.id : undefined;
}

export async function processCampaign(campaignId: string): Promise<void> {
  if (activeCampaigns.has(campaignId)) return;
  activeCampaigns.add(campaignId);
  try {
    const campaign = await Campaign.findOneAndUpdate({ _id: campaignId, status: { $in: ["pending", "scheduled"] }, paused: { $ne: true }, $or: [{ scheduledFor: { $exists: false } }, { scheduledFor: { $lte: new Date() } }] }, { $set: { status: "processing" } }, { new: true, includeResultMetadata: false });
    if (!campaign) return;
    const business = await Business.findOne().where("_id").equals(campaign.businessId);
    if (!business) { await Campaign.updateOne({ _id: campaign._id }, { $set: { status: "failed" } }); return; }
    const integration = await BusinessMarketingIntegration.findOne({ businessId: campaign.businessId }).select("+emailApiKeyEncrypted");
    if (!integration?.emailApiKeyEncrypted || !integration.emailSenderAddress) {
      await CampaignRecipient.updateMany({ campaignId: campaign._id, businessId: campaign.businessId, status: "pending" }, { $set: { status: "failed", errorCode: "EMAIL_INTEGRATION_INCOMPLETE" } });
      await Campaign.updateOne({ _id: campaign._id }, { $set: { status: "failed" } });
      return;
    }
    const providerApiKey = decryptProviderCredential(integration.emailApiKeyEncrypted);
    const today = new Date();
    if (today.toDateString() !== business.emailUsageResetDate.toDateString()) {
      await Business.updateOne({ _id: business._id }, { $set: { emailsSentToday: 0, emailUsageResetDate: today } });
      business.emailsSentToday = 0;
      business.emailUsageResetDate = today;
    }
    const cursor = CampaignRecipient.find({ campaignId: campaign._id, businessId: campaign.businessId, status: "pending" }).cursor({ batchSize: 50 });
    for await (const recipient of cursor) {
      const current = await Campaign.findById(campaign._id).select("paused status");
      if (!current || current.paused || current.status === "paused" || current.status === "cancelled") { if (current?.paused) await Campaign.updateOne({ _id: campaign._id }, { $set: { status: "paused" } }); return; }
      const claim = await CampaignRecipient.updateOne({ _id: recipient._id, status: "pending" }, { $set: { status: "sending" } });
      if (!claim.modifiedCount) continue;
      try {
        const customer = await User.findOne().where("_id").equals(recipient.customerId).where("businessId").equals(campaign.businessId).where("role").equals(UserRole.CUSTOMER).where("status").equals("active").where("emailStatus").equals("valid").select("email");
        if (!customer?.email || customer.email.toLowerCase() !== recipient.emailSnapshot.toLowerCase()) {
          await CampaignRecipient.updateOne({ _id: recipient._id }, { $set: { status: "skipped", errorCode: "CUSTOMER_NOT_MARKETABLE" } });
          continue;
        }
        const reservation = await Business.updateOne({ _id: business._id, emailsSentToday: { $lt: business.dailyEmailLimit } }, { $inc: { emailsSentToday: 1 } });
        if (!reservation.modifiedCount) {
          const tomorrow = new Date(); tomorrow.setHours(24, 0, 0, 0);
          await Campaign.updateOne({ _id: campaign._id }, { $set: { status: "pending", scheduledFor: tomorrow } });
          return;
        }
        const fromName = (integration.emailSenderName || business.name).replace(/[\r\n<>]/g, " ").trim() || "Business";
        let messageId: string | undefined;
        const unsubscribeUrl = new URL("/api/business/campaigns/unsubscribe", env.CLIENT_APP_URL); unsubscribeUrl.searchParams.set("email", recipient.emailSnapshot);
        const emailHtml = `${campaign.html}<div style="margin:24px auto 0;max-width:600px;text-align:center;color:#64748b;font:12px Arial,sans-serif">You received this message because you are a customer of ${business.name.replace(/[&<>"']/g, " ")}. <a href="${unsubscribeUrl.toString()}" style="color:#475569">Unsubscribe</a></div>`;
        try { messageId = await sendCampaignEmail({ apiKey: providerApiKey, from: `${fromName} <${integration.emailSenderAddress}>`, replyTo: integration.emailReplyTo, to: recipient.emailSnapshot, subject: campaign.subject, html: emailHtml }); }
        catch (error) { await Business.updateOne({ _id: business._id }, { $inc: { emailsSentToday: -1 } }); throw error; }
        await CampaignRecipient.updateOne({ _id: recipient._id }, { $set: { status: "sent", sentAt: new Date(), ...(messageId ? { providerMessageId: messageId } : {}) } });
        if (messageId) await CampaignLog.create({ campaignId: campaign._id, email: recipient.emailSnapshot.toLowerCase(), messageId, status: "sent" });
        await Campaign.updateOne({ _id: campaign._id }, { $inc: { sentCount: 1 } });
      } catch (error) {
        const code = error instanceof Error ? error.name.slice(0, 80) : "DELIVERY_FAILED";
        await CampaignRecipient.updateOne({ _id: recipient._id }, { $set: { status: "failed", errorCode: code } });
        await Campaign.updateOne({ _id: campaign._id }, { $inc: { failedCount: 1 } });
        logger.warn({ err: error, campaignId, recipientId: recipient._id.toString() }, "Campaign recipient delivery failed");
      }
    }
    const remaining = await CampaignRecipient.countDocuments({ campaignId: campaign._id, status: { $in: ["pending", "sending"] } });
    if (!remaining) await Campaign.updateOne({ _id: campaign._id, status: "processing" }, { $set: { status: "completed" } });
  } catch (error) {
    logger.error({ err: error, campaignId }, "Campaign processing failed");
    await CampaignRecipient.updateMany({ campaignId, status: { $in: ["pending", "sending"] } }, { $set: { status: "failed", errorCode: "CAMPAIGN_PROCESSING_FAILED" } });
    await Campaign.updateOne({ _id: campaignId, status: { $ne: "paused" } }, { $set: { status: "failed" } });
  } finally { activeCampaigns.delete(campaignId); }
}

export async function processScheduledCampaigns(): Promise<void> {
  const dueCampaigns = await Campaign.find({ status: { $in: ["pending", "scheduled"] }, paused: { $ne: true }, scheduledFor: { $lte: new Date() } }).limit(20).select("_id");
  for (const campaign of dueCampaigns) void processCampaign(campaign._id.toString());
}
