import type { RequestHandler } from "express";
import { createVerify } from "node:crypto";
import { env } from "../config/env.js";
import { CampaignLog } from "../models/CampaignLog.js";
import { Campaign } from "../models/Campaign.js";
import { CampaignRecipient } from "../models/CampaignRecipient.js";
import { User } from "../models/User.js";

interface SnsEnvelope {
  Type?: string;
  Message?: string;
  MessageId?: string;
  Subject?: string;
  Timestamp?: string;
  TopicArn?: string;
  Token?: string;
  SubscribeURL?: string;
  Signature?: string;
  SignatureVersion?: string;
  SigningCertURL?: string;
}
const certificateCache = new Map<string, { pem: string; expires: number }>();

export const handleSesSns: RequestHandler = async (req, res) => {
  if (!env.SES_SNS_TOPIC_ARN) {
    res.status(503).json({ error: "SES notification topic is not configured" });
    return;
  }
  const envelope = req.body as SnsEnvelope;
  if (
    !envelope ||
    typeof envelope !== "object" ||
    envelope.TopicArn !== env.SES_SNS_TOPIC_ARN ||
    !envelope.Signature ||
    !envelope.SigningCertURL ||
    !envelope.Type
  ) {
    res.status(400).json({ error: "Invalid notification envelope" });
    return;
  }
  if (!(await verifySnsEnvelope(envelope))) {
    res.status(403).json({ error: "Invalid notification signature" });
    return;
  }

  if (envelope.Type === "SubscriptionConfirmation") {
    if (!envelope.SubscribeURL || !isTrustedSnsUrl(envelope.SubscribeURL)) {
      res.status(400).json({ error: "Invalid subscription confirmation URL" });
      return;
    }
    const confirmation = await fetch(envelope.SubscribeURL, {
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    });
    if (!confirmation.ok) {
      res
        .status(502)
        .json({ error: "Could not confirm notification subscription" });
      return;
    }
    res.json({ message: "Subscribed" });
    return;
  }
  if (envelope.Type !== "Notification" || !envelope.Message) {
    res.json({ ok: true });
    return;
  }

  let message: Record<string, unknown>;
  try {
    message = JSON.parse(envelope.Message) as Record<string, unknown>;
  } catch {
    res.status(400).json({ error: "Invalid notification message" });
    return;
  }
  const notificationType = message.notificationType;
  const mail = message.mail as
    | { messageId?: string; destination?: string[] }
    | undefined;
  const messageId = mail?.messageId;
  if (!messageId || typeof messageId !== "string") {
    res.json({ ok: true });
    return;
  }

  let recipients: string[] = [];
  let status: "delivered" | "bounced" | "complaint" | undefined;
  if (notificationType === "Delivery") {
    status = "delivered";
    recipients = mail?.destination ?? [];
  }
  if (notificationType === "Bounce") {
    status = "bounced";
    const bounce = message.bounce as
      | { bouncedRecipients?: Array<{ emailAddress?: string }> }
      | undefined;
    recipients =
      bounce?.bouncedRecipients?.flatMap((recipient) =>
        recipient.emailAddress ? [recipient.emailAddress] : [],
      ) ?? [];
  }
  if (notificationType === "Complaint") {
    status = "complaint";
    const complaint = message.complaint as
      | { complainedRecipients?: Array<{ emailAddress?: string }> }
      | undefined;
    recipients =
      complaint?.complainedRecipients?.flatMap((recipient) =>
        recipient.emailAddress ? [recipient.emailAddress] : [],
      ) ?? [];
  }
  if (!status) {
    res.json({ ok: true });
    return;
  }
  for (const email of recipients) {
    const log = await CampaignLog.findOne({ messageId, email: email.toLowerCase() }).select("campaignId");
    if (!log) continue;
    await CampaignLog.updateOne({ _id: log._id }, { $set: { status } });
    const campaign = await Campaign.findOne().where("_id").equals(log.campaignId).select("businessId").lean();
    if (!campaign) continue;
    await CampaignRecipient.updateOne(
      { campaignId: log.campaignId, emailSnapshot: email.toLowerCase() },
      { $set: { status, ...(status === "delivered" ? { deliveredAt: new Date() } : {}) } },
    );
    if (status === "bounced" || status === "complaint")
      await User.updateOne(
        { email: email.toLowerCase(), businessId: campaign.businessId } as never,
        { $set: { emailStatus: status } } as never,
      );
  }
  res.json({ ok: true });
};

async function verifySnsEnvelope(envelope: SnsEnvelope): Promise<boolean> {
  if (
    !envelope.Signature ||
    !envelope.SignatureVersion ||
    !envelope.SigningCertURL ||
    !isTrustedSnsUrl(envelope.SigningCertURL)
  )
    return false;
  if (envelope.SignatureVersion !== "1" && envelope.SignatureVersion !== "2")
    return false;
  const cert = await getCertificate(envelope.SigningCertURL);
  if (!cert) return false;
  const fields =
    envelope.Type === "Notification"
      ? [
          "Message",
          "MessageId",
          ...(envelope.Subject ? ["Subject"] : []),
          "Timestamp",
          "TopicArn",
          "Type",
        ]
      : [
          "Message",
          "MessageId",
          "SubscribeURL",
          "Timestamp",
          "Token",
          "TopicArn",
          "Type",
        ];
  let canonical = "";
  for (const field of fields) {
    const value = envelope[field as keyof SnsEnvelope];
    if (typeof value !== "string") return false;
    canonical += `${field}\n${value}\n`;
  }
  try {
    const verifier = createVerify(
      envelope.SignatureVersion === "1" ? "RSA-SHA1" : "RSA-SHA256",
    );
    verifier.update(canonical, "utf8");
    verifier.end();
    return verifier.verify(cert, envelope.Signature, "base64");
  } catch {
    return false;
  }
}

async function getCertificate(url: string): Promise<string | null> {
  const cached = certificateCache.get(url);
  if (cached && cached.expires > Date.now()) return cached.pem;
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    });
    if (!response.ok) return null;
    const pem = await response.text();
    if (pem.length > 20_000 || !pem.includes("-----BEGIN CERTIFICATE-----"))
      return null;
    certificateCache.set(url, { pem, expires: Date.now() + 60 * 60 * 1000 });
    return pem;
  } catch {
    return null;
  }
}

function isTrustedSnsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      /^sns\.[a-z0-9-]+\.amazonaws\.com(?:\.cn)?$/i.test(url.hostname) &&
      (url.pathname === "/" ||
        /^\/SimpleNotificationService-[a-zA-Z0-9_-]+\.pem$/.test(url.pathname))
    );
  } catch {
    return false;
  }
}
