import type { RequestHandler } from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import { BusinessMarketingIntegration } from "../models/BusinessMarketingIntegration.js";
import { UserRole } from "../models/User.js";
import {
  decryptProviderCredential,
  encryptProviderCredential,
  getBusinessMarketingIntegration,
  listApprovedWhatsAppTemplates,
  verifyResendIntegration,
  verifyWhatsAppIntegration,
} from "../services/marketing-integration.service.js";
import { ApiError } from "../utils/ApiError.js";

function requireMarketingAdmin(req: Parameters<RequestHandler>[0]): string {
  if (!req.auth?.businessId || req.auth.role !== UserRole.BUSINESS_ADMIN) {
    throw new ApiError(403, "Business administrator access is required");
  }
  return req.auth.businessId;
}

function integrationStatus(integration: NonNullable<Awaited<ReturnType<typeof getBusinessMarketingIntegration>>>) {
  return {
    email: {
      provider: integration.emailProvider,
      configured: Boolean(integration.emailApiKeyEncrypted && integration.emailSenderAddress),
      senderName: integration.emailSenderName ?? "",
      senderAddress: integration.emailSenderAddress ?? "",
      replyTo: integration.emailReplyTo ?? "",
    },
    whatsapp: {
      configured: Boolean(integration.whatsappAccessTokenEncrypted && integration.whatsappPhoneNumberId && integration.whatsappBusinessAccountId),
      phoneNumberId: integration.whatsappPhoneNumberId ?? "",
      businessAccountId: integration.whatsappBusinessAccountId ?? "",
    },
  };
}

export const getMarketingIntegrations: RequestHandler = async (req, res) => {
  const businessId = requireMarketingAdmin(req);
  const integration = await getBusinessMarketingIntegration(businessId);
  res.json({
    email: {
      provider: "resend",
      configured: Boolean(integration?.emailApiKeyEncrypted && integration.emailSenderAddress),
      senderName: integration?.emailSenderName ?? "",
      senderAddress: integration?.emailSenderAddress ?? "",
      replyTo: integration?.emailReplyTo ?? "",
    },
    whatsapp: {
      configured: Boolean(integration?.whatsappAccessTokenEncrypted && integration.whatsappPhoneNumberId && integration.whatsappBusinessAccountId),
      phoneNumberId: integration?.whatsappPhoneNumberId ?? "",
      businessAccountId: integration?.whatsappBusinessAccountId ?? "",
    },
  });
};

const saveSchema = z.object({
  emailSenderName: z.union([z.string().trim().min(1).max(100), z.literal("")]).optional(),
  emailSenderAddress: z.string().trim().email().max(254).optional(),
  emailReplyTo: z.union([z.string().trim().email().max(254), z.literal("")]).optional(),
  resendApiKey: z.string().trim().min(1).max(512).optional(),
  clearResendApiKey: z.boolean().optional(),
  whatsappAccessToken: z.string().trim().min(1).max(4096).optional(),
  whatsappPhoneNumberId: z.string().trim().min(1).max(100).optional(),
  whatsappBusinessAccountId: z.string().trim().min(1).max(100).optional(),
  clearWhatsAppAccessToken: z.boolean().optional(),
}).strict();

export const saveMarketingIntegrations: RequestHandler = async (req, res) => {
  const businessId = requireMarketingAdmin(req);
  const parsed = saveSchema.safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Provider settings are invalid", "INVALID_MARKETING_INTEGRATION");
  const values = parsed.data;
  if (!Object.values(values).some((value) => value !== undefined)) {
    throw new ApiError(400, "Provide at least one provider setting to save", "EMPTY_MARKETING_INTEGRATION");
  }
  if ((values.resendApiKey && values.clearResendApiKey) || (values.whatsappAccessToken && values.clearWhatsAppAccessToken)) {
    throw new ApiError(400, "A provider credential cannot be replaced and removed in the same request", "CONFLICTING_MARKETING_CREDENTIAL_ACTION");
  }
  if ((values.resendApiKey || values.whatsappAccessToken) && !env.MARKETING_CREDENTIAL_ENCRYPTION_KEY) {
    throw new ApiError(503, "Marketing credential encryption is not configured on the server");
  }

  const set: Record<string, string> = {};
  const unset: Record<string, 1> = {};
  if (values.emailSenderName !== undefined) {
    if (values.emailSenderName) set.emailSenderName = values.emailSenderName;
    else unset.emailSenderName = 1;
  }
  if (values.emailSenderAddress !== undefined) set.emailSenderAddress = values.emailSenderAddress.toLowerCase();
  if (values.emailReplyTo !== undefined) {
    if (values.emailReplyTo) set.emailReplyTo = values.emailReplyTo.toLowerCase();
    else unset.emailReplyTo = 1;
  }
  if (values.resendApiKey) set.emailApiKeyEncrypted = encryptProviderCredential(values.resendApiKey);
  if (values.clearResendApiKey) unset.emailApiKeyEncrypted = 1;
  if (values.whatsappAccessToken) set.whatsappAccessTokenEncrypted = encryptProviderCredential(values.whatsappAccessToken);
  if (values.clearWhatsAppAccessToken) unset.whatsappAccessTokenEncrypted = 1;
  if (values.whatsappPhoneNumberId !== undefined) set.whatsappPhoneNumberId = values.whatsappPhoneNumberId;
  if (values.whatsappBusinessAccountId !== undefined) set.whatsappBusinessAccountId = values.whatsappBusinessAccountId;

  const update: Record<string, unknown> = { $set: { ...set, emailProvider: "resend" } };
  if (Object.keys(unset).length) update.$unset = unset;
  const integration = await BusinessMarketingIntegration.findOneAndUpdate(
    { businessId },
    update,
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).select("+emailApiKeyEncrypted +whatsappAccessTokenEncrypted");
  if (!integration) throw new ApiError(500, "Provider settings could not be saved");
  res.json({ message: "Provider settings saved.", ...integrationStatus(integration) });
};

export const testResendIntegration: RequestHandler = async (req, res) => {
  const businessId = requireMarketingAdmin(req);
  const integration = await getBusinessMarketingIntegration(businessId);
  if (!integration?.emailApiKeyEncrypted || !integration.emailSenderAddress) {
    throw new ApiError(400, "Save a Resend API key and sender email before testing", "EMAIL_INTEGRATION_INCOMPLETE");
  }
  if (!env.MARKETING_CREDENTIAL_ENCRYPTION_KEY) throw new ApiError(503, "Marketing credential encryption is not configured on the server");
  try {
    await verifyResendIntegration({
      apiKey: decryptProviderCredential(integration.emailApiKeyEncrypted),
      senderAddress: integration.emailSenderAddress,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "The sender email domain is not verified in this Resend account") {
      throw new ApiError(400, error.message, "RESEND_DOMAIN_UNVERIFIED");
    }
    if (error instanceof Error) throw new ApiError(502, error.message, "RESEND_VERIFICATION_FAILED");
    throw error;
  }
  res.json({ message: "Resend credentials are valid and the sender domain is verified." });
};

export const testWhatsAppIntegration: RequestHandler = async (req, res) => {
  const businessId = requireMarketingAdmin(req);
  const integration = await getBusinessMarketingIntegration(businessId);
  if (!integration?.whatsappAccessTokenEncrypted || !integration.whatsappPhoneNumberId || !integration.whatsappBusinessAccountId) {
    throw new ApiError(400, "Save the WhatsApp access token, phone number ID, and business account ID before testing", "WHATSAPP_INTEGRATION_INCOMPLETE");
  }
  if (!env.MARKETING_CREDENTIAL_ENCRYPTION_KEY) throw new ApiError(503, "Marketing credential encryption is not configured on the server");
  let account: Awaited<ReturnType<typeof verifyWhatsAppIntegration>>;
  try {
    account = await verifyWhatsAppIntegration({
      accessToken: decryptProviderCredential(integration.whatsappAccessTokenEncrypted),
      phoneNumberId: integration.whatsappPhoneNumberId,
    });
  } catch (error) {
    if (error instanceof Error) throw new ApiError(502, error.message, "WHATSAPP_VERIFICATION_FAILED");
    throw error;
  }
  res.json({ message: "WhatsApp Cloud API credentials are valid.", ...account });
};

export const getWhatsAppTemplates: RequestHandler = async (req, res) => {
  const businessId = requireMarketingAdmin(req);
  const integration = await getBusinessMarketingIntegration(businessId);
  if (!integration?.whatsappAccessTokenEncrypted || !integration.whatsappBusinessAccountId) {
    throw new ApiError(400, "Save and test the WhatsApp Cloud API connection first", "WHATSAPP_INTEGRATION_INCOMPLETE");
  }
  if (!env.MARKETING_CREDENTIAL_ENCRYPTION_KEY) throw new ApiError(503, "Marketing credential encryption is not configured on the server");
  let templates: Awaited<ReturnType<typeof listApprovedWhatsAppTemplates>>;
  try {
    templates = await listApprovedWhatsAppTemplates({
      accessToken: decryptProviderCredential(integration.whatsappAccessTokenEncrypted),
      businessAccountId: integration.whatsappBusinessAccountId,
    });
  } catch (error) {
    if (error instanceof Error) throw new ApiError(502, error.message, "WHATSAPP_TEMPLATE_LOOKUP_FAILED");
    throw error;
  }
  res.json({ templates });
};
