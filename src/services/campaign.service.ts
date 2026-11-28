import { Campaign } from "../models/Campaign.js";
import { CampaignRecipient } from "../models/CampaignRecipient.js";
import { CampaignLog } from "../models/CampaignLog.js";
import { BusinessMarketingIntegration } from "../models/BusinessMarketingIntegration.js";
import { Business } from "../models/Business.js";
import { User, UserRole } from "../models/User.js";
import { logger } from "../config/logger.js";
import { env } from "../config/env.js";
import { businessCampaignEmailFrom, renderEmail, sendCampaignEmail } from "./email.service.js";
import { sendEarnStackCampaignWhatsApp, sendEarnStackSms } from "./customer-messaging.service.js";

export async function ensureCampaignIndexes(): Promise<void> {
  await Promise.all([Campaign.createIndexes(), CampaignRecipient.createIndexes(), CampaignLog.createIndexes(), BusinessMarketingIntegration.createIndexes()]);
}

const activeCampaigns = new Set<string>();

export async function processCampaign(campaignId: string): Promise<void> {
  if (activeCampaigns.has(campaignId)) return;
  activeCampaigns.add(campaignId);
  try {
    const campaign = await Campaign.findOneAndUpdate({ _id: campaignId, status: { $in: ["pending", "scheduled"] }, paused: { $ne: true }, $or: [{ scheduledFor: { $exists: false } }, { scheduledFor: { $lte: new Date() } }] }, { $set: { status: "processing" } }, { new: true, includeResultMetadata: false });
    if (!campaign) return;
    const business = await Business.findOne().where("_id").equals(campaign.businessId);
    if (!business) { await Campaign.updateOne({ _id: campaign._id }, { $set: { status: "failed" } }); return; }
    const channel = campaign.channel ?? "email";
    const today = new Date();
    if (channel === "email" && today.toDateString() !== business.emailUsageResetDate.toDateString()) {
      await Business.updateOne({ _id: business._id }, { $set: { emailsSentToday: 0, emailUsageResetDate: today } });
      business.emailsSentToday = 0; business.emailUsageResetDate = today;
    }
    const cursor = CampaignRecipient.find({ campaignId: campaign._id, businessId: campaign.businessId, status: "pending" }).cursor({ batchSize: 50 });
    for await (const recipient of cursor) {
      const current = await Campaign.findById(campaign._id).select("paused status");
      if (!current || current.paused || current.status === "paused" || current.status === "cancelled") { if (current?.paused) await Campaign.updateOne({ _id: campaign._id }, { $set: { status: "paused" } }); return; }
      const claim = await CampaignRecipient.updateOne({ _id: recipient._id, status: "pending" }, { $set: { status: "sending" } });
      if (!claim.modifiedCount) continue;
      try {
        const customer = await User.findOne().where("_id").equals(recipient.customerId).where("businessId").equals(campaign.businessId).where("role").equals(UserRole.CUSTOMER).where("status").nin(["blocked", "inactive"]).where("archivedAt").exists(false).select("name email phone emailStatus whatsappOptIn smsOptIn communicationPreferences");
        const contactStillEligible = channel === "email"
          ? customer?.email && customer.emailStatus === "valid" && customer.communicationPreferences?.marketing.email === true && customer.email.toLowerCase() === recipient.emailSnapshot?.toLowerCase()
          : Boolean(customer?.phone && customer.phone === recipient.phoneSnapshot && (channel === "sms" ? customer.communicationPreferences ? customer.communicationPreferences.marketing.sms === true : customer.smsOptIn === true : customer.communicationPreferences?.marketing.whatsapp === true));
        if (!contactStillEligible || !customer) {
          await CampaignRecipient.updateOne({ _id: recipient._id }, { $set: { status: "skipped", errorCode: "CUSTOMER_NOT_MARKETABLE" } });
          continue;
        }
        const reservation = channel === "email" ? await Business.updateOne({ _id: business._id, emailsSentToday: { $lt: business.dailyEmailLimit } }, { $inc: { emailsSentToday: 1 } }) : { modifiedCount: 1 };
        if (!reservation.modifiedCount) {
          const tomorrow = new Date(); tomorrow.setHours(24, 0, 0, 0);
          await Campaign.updateOne({ _id: campaign._id }, { $set: { status: "pending", scheduledFor: tomorrow } });
          return;
        }
        let messageId: string | undefined;
        const plainMessage = campaign.html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
        try {
          if (channel === "email" && customer.email) {
            const unsubscribeUrl = new URL("/api/business/campaigns/unsubscribe", env.CLIENT_APP_URL); unsubscribeUrl.searchParams.set("email", recipient.emailSnapshot!);
            const storedContent = campaign.html.trim();
            const legacyContent = /^<!doctype\s+html/i.test(storedContent)
              ? storedContent.match(/<body[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? storedContent
              : storedContent;
            const emailHtml = renderEmail({
              title: campaign.subject,
              recipientName: customer.name,
              businessName: business.name,
              contentHtml: legacyContent,
              unsubscribeUrl: unsubscribeUrl.toString(),
            });
            messageId = await sendCampaignEmail({ to: recipient.emailSnapshot!, from: businessCampaignEmailFrom(business.name), replyTo: business.email, subject: campaign.subject, html: emailHtml });
          } else if (channel === "sms" && customer.phone) {
            messageId = await sendEarnStackSms({ to: recipient.phoneSnapshot!, message: `${campaign.subject}\n${plainMessage}` });
          } else if (channel === "whatsapp" && customer.phone) {
            messageId = await sendEarnStackCampaignWhatsApp({ to: recipient.phoneSnapshot!, subject: campaign.subject, message: plainMessage });
          } else throw new Error("Campaign channel is unavailable");
        } catch (error) { if (channel === "email") await Business.updateOne({ _id: business._id }, { $inc: { emailsSentToday: -1 } }); throw error; }
        await CampaignRecipient.updateOne({ _id: recipient._id }, { $set: { status: "sent", sentAt: new Date(), ...(messageId ? { providerMessageId: messageId } : {}) } });
        if (messageId && recipient.emailSnapshot) await CampaignLog.create({ campaignId: campaign._id, email: recipient.emailSnapshot.toLowerCase(), messageId, status: "sent" });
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
