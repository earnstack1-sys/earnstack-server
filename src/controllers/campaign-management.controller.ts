import type { RequestHandler } from "express";
import { z } from "zod";
import { Campaign } from "../models/Campaign.js";
import { CampaignRecipient } from "../models/CampaignRecipient.js";
import { User, UserRole } from "../models/User.js";
import { ApiError } from "../utils/ApiError.js";
import { processCampaign } from "../services/campaign.service.js";
import { env } from "../config/env.js";

function requireCampaignAdmin(req: Parameters<RequestHandler>[0]): string {
  if (!req.auth?.businessId || req.auth.role !== UserRole.BUSINESS_ADMIN)
    throw new ApiError(403, "Business owner access is required");
  return req.auth.businessId;
}

function campaignId(req: Parameters<RequestHandler>[0]): string {
  const id = typeof req.params.id === "string" ? req.params.id : "";
  if (!id) throw new ApiError(400, "Campaign ID is required");
  return id;
}

async function ownedCampaign(id: string, businessId: string) {
  const campaign = await Campaign.findOne()
    .where("_id")
    .equals(id)
    .where("businessId")
    .equals(businessId);
  if (!campaign) throw new ApiError(404, "Campaign not found");
  return campaign;
}

const scheduledForSchema = z.string().datetime({ offset: true }).optional();

export const resendCampaign: RequestHandler = async (req, res) => {
  const businessId = requireCampaignAdmin(req);
  const body = z
    .object({ scheduledFor: scheduledForSchema })
    .safeParse(req.body ?? {});
  if (!body.success) throw new ApiError(400, "Invalid scheduled time");
  const campaign = await ownedCampaign(campaignId(req), businessId);
  const scheduledFor = body.data.scheduledFor
    ? new Date(body.data.scheduledFor)
    : undefined;
  const recipients = await CampaignRecipient.find({ campaignId: campaign._id, businessId }).select("customerId nameSnapshot emailSnapshot").lean();
  if (!recipients.length) throw new ApiError(409, "This campaign has no saved audience to resend", "CAMPAIGN_RECIPIENTS_MISSING");
  const copy = await Campaign.create({ businessId, name: `${campaign.name || campaign.subject} (resend)`.slice(0, 160), description: campaign.description, objective: campaign.objective, channel: campaign.channel || "email", subject: campaign.subject, html: campaign.html, status: scheduledFor ? "scheduled" : "pending", totalRecipients: recipients.length, audienceSize: recipients.length, sentCount: 0, failedCount: 0, paused: false, scheduledFor });
  await CampaignRecipient.insertMany(recipients.map((recipient) => ({ businessId, campaignId: copy._id, customerId: recipient.customerId, nameSnapshot: recipient.nameSnapshot, emailSnapshot: recipient.emailSnapshot, status: "pending" })));
  if (!scheduledFor) void processCampaign(copy._id.toString());
  res.json({ message: "A new campaign run was created; the original history is preserved", campaign: copy });
};

export const editCampaign: RequestHandler = async (req, res) => {
  const businessId = requireCampaignAdmin(req);
  const body = z
    .object({
      subject: z.string().trim().min(1).max(200).optional(),
      html: z.string().min(1).max(100_000).optional(),
      scheduledFor: scheduledForSchema,
    })
    .refine(
      (data) =>
        data.subject !== undefined ||
        data.html !== undefined ||
        data.scheduledFor !== undefined,
    )
    .safeParse(req.body);
  if (!body.success) throw new ApiError(400, "Invalid campaign update");
  const campaign = await ownedCampaign(campaignId(req), businessId);
  if (!["pending", "scheduled", "paused"].includes(campaign.status) || campaign.sentCount > 0)
    throw new ApiError(409, "Only a campaign with no delivery history can be edited", "CAMPAIGN_IMMUTABLE");
  if (body.data.subject !== undefined) campaign.subject = body.data.subject;
  if (body.data.html !== undefined) campaign.html = body.data.html;
  if (body.data.scheduledFor !== undefined)
    campaign.scheduledFor = new Date(body.data.scheduledFor);
  await campaign.save();
  res.json({ message: "Campaign updated", campaign });
};

export const pauseCampaign: RequestHandler = async (req, res) => {
  const campaign = await ownedCampaign(campaignId(req), requireCampaignAdmin(req));
  if (!["pending", "scheduled", "processing"].includes(campaign.status)) throw new ApiError(409, "Only a campaign that has not completed can be paused", "CAMPAIGN_NOT_PAUSABLE");
  campaign.paused = true; campaign.status = "paused"; await campaign.save();
  res.json({ campaign });
};

export const resumeCampaign: RequestHandler = async (req, res) => {
  const campaign = await ownedCampaign(campaignId(req), requireCampaignAdmin(req));
  if (campaign.status !== "paused" && !campaign.paused) throw new ApiError(409, "Campaign is not paused", "CAMPAIGN_NOT_PAUSED");
  campaign.paused = false; campaign.status = campaign.scheduledFor && campaign.scheduledFor.getTime() > Date.now() ? "scheduled" : "pending"; await campaign.save();
  if (campaign.status === "pending") void processCampaign(campaign._id.toString());
  res.json({ campaign });
};

export const resendCampaignExternal: RequestHandler = async (req, res) => {
  const businessId = requireCampaignAdmin(req);
  if (!env.EMAIL_SERVER_URL || !env.INTERNAL_API_KEY)
    throw new ApiError(503, "Campaign delivery service is not configured");
  const body = z
    .object({ scheduledFor: scheduledForSchema })
    .safeParse(req.body ?? {});
  if (!body.success) throw new ApiError(400, "Invalid scheduled time");
  const campaign = await ownedCampaign(campaignId(req), businessId);
  campaign.status = "pending";
  campaign.sentCount = 0;
  campaign.failedCount = 0;
  campaign.paused = false;
  campaign.scheduledFor = body.data.scheduledFor
    ? new Date(body.data.scheduledFor)
    : undefined;
  await campaign.save();
  const response = await fetch(
    `${env.EMAIL_SERVER_URL.replace(/\/$/, "")}/campaigns/create`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": env.INTERNAL_API_KEY,
      },
      body: JSON.stringify({
        campaignId: campaign._id,
        businessId,
        subject: campaign.subject,
        html: campaign.html,
        scheduledFor: campaign.scheduledFor,
      }),
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (!response.ok) throw new ApiError(502, "Failed to resend campaign");
  const externalServerResponse: unknown = await response.json().catch(() => {
    throw new ApiError(502, "Campaign delivery service returned invalid JSON");
  });
  res.json({
    message: "Campaign resend started",
    campaign,
    externalServerResponse,
  });
};

export const deleteCampaign: RequestHandler = async (req, res) => {
  const businessId = requireCampaignAdmin(req);
  const campaign = await ownedCampaign(campaignId(req), businessId);
  if (campaign.status === "processing") throw new ApiError(409, "Pause the campaign before cancelling it", "CAMPAIGN_PROCESSING");
  campaign.status = "cancelled"; campaign.paused = true; await campaign.save();
  await CampaignRecipient.updateMany({ campaignId: campaign._id, businessId, status: "pending" }, { $set: { status: "skipped", errorCode: "CAMPAIGN_CANCELLED" } });
  res.json({ message: "Campaign cancelled; recipient and delivery history is preserved", campaign });
};

export const unsubscribeFromCampaigns: RequestHandler = async (req, res) => {
  const email =
    typeof req.query.email === "string"
      ? req.query.email.trim().toLowerCase()
      : "";
  if (!email || !z.string().email().safeParse(email).success) {
    res.status(400).json({ error: "Invalid request" });
    return;
  }
  await User.updateOne(
    { email } as never,
        { $set: { emailStatus: "unsubscribed" } } as never,
  );
  res
    .type("html")
    .send(
      '<!doctype html><html><body style="font-family:Arial;text-align:center;padding:50px"><h2>You have successfully unsubscribed.</h2><p>You will no longer receive emails from us.</p></body></html>',
    );
};
