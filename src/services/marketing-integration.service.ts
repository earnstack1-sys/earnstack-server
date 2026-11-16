import { env } from "../config/env.js";
import { BusinessMarketingIntegration } from "../models/BusinessMarketingIntegration.js";
import {
  decryptMarketingCredential,
  encryptMarketingCredential,
} from "../utils/marketing-credential-crypto.js";

const GRAPH_API_VERSION = "v21.0";

export function getMarketingEncryptionKey(): string {
  if (!env.MARKETING_CREDENTIAL_ENCRYPTION_KEY) {
    throw new Error(
      "Set MARKETING_CREDENTIAL_ENCRYPTION_KEY on the server before saving provider credentials",
    );
  }
  return env.MARKETING_CREDENTIAL_ENCRYPTION_KEY;
}

export function encryptProviderCredential(value: string): string {
  return encryptMarketingCredential(value, getMarketingEncryptionKey());
}

export function decryptProviderCredential(value: string): string {
  return decryptMarketingCredential(value, getMarketingEncryptionKey());
}

async function providerJson(
  url: string,
  token: string,
): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10_000),
  });
  let result: Record<string, unknown>;
  try {
    result = (await response.json()) as Record<string, unknown>;
  } catch {
    throw new Error("The provider returned an unreadable response");
  }
  if (!response.ok) {
    if (response.status === 401 || response.status === 403)
      throw new Error("The provider rejected the credentials or permissions");
    throw new Error(`The provider request failed (HTTP ${response.status})`);
  }
  return result;
}

export async function verifyResendIntegration(input: {
  apiKey: string;
  senderAddress: string;
}): Promise<void> {
  const result = await providerJson(
    "https://api.resend.com/domains",
    input.apiKey,
  );
  const domains = Array.isArray(result.data)
    ? (result.data as Array<{ name?: unknown; status?: unknown }>)
    : [];
  const senderDomain = input.senderAddress.split("@").at(-1)?.toLowerCase();
  const verified = domains.some(
    (domain) =>
      typeof domain.name === "string" &&
      domain.name.toLowerCase() === senderDomain &&
      domain.status === "verified",
  );
  if (!verified)
    throw new Error(
      "The sender email domain is not verified in this Resend account",
    );
}

export async function verifyWhatsAppIntegration(input: {
  accessToken: string;
  phoneNumberId: string;
}): Promise<{ displayPhoneNumber: string; verifiedName: string }> {
  const result = await providerJson(
    `https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(input.phoneNumberId)}?fields=display_phone_number,verified_name`,
    input.accessToken,
  );
  return {
    displayPhoneNumber:
      typeof result.display_phone_number === "string"
        ? result.display_phone_number
        : "",
    verifiedName:
      typeof result.verified_name === "string" ? result.verified_name : "",
  };
}

export async function listApprovedWhatsAppTemplates(input: {
  accessToken: string;
  businessAccountId: string;
}): Promise<
  Array<{ id: string; name: string; language: string; category: string }>
> {
  const result = await providerJson(
    `https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(input.businessAccountId)}/message_templates?fields=id,name,status,language,category&limit=100`,
    input.accessToken,
  );
  const templates = Array.isArray(result.data)
    ? (result.data as Array<Record<string, unknown>>)
    : [];
  return templates
    .filter(
      (template) =>
        template.status === "APPROVED" &&
        typeof template.id === "string" &&
        typeof template.name === "string" &&
        typeof template.language === "string",
    )
    .map((template) => ({
      id: template.id as string,
      name: template.name as string,
      language: template.language as string,
      category:
        typeof template.category === "string" ? template.category : "UNKNOWN",
    }));
}

export async function getBusinessMarketingIntegration(businessId: string) {
  return BusinessMarketingIntegration.findOne({ businessId }).select(
    "+emailApiKeyEncrypted +whatsappAccessTokenEncrypted",
  );
}
