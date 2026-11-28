import { env } from "../config/env.js";

export function normalizeCustomerPhone(value: string): string {
  const digits = value.replace(/\D/g, "");
  const normalized =
    digits.startsWith("0") && digits.length === 11
      ? `234${digits.slice(1)}`
      : digits;
  if (normalized.length < 8 || normalized.length > 15)
    throw new Error("Customer phone number is not valid for messaging");
  return normalized;
}

export async function sendEarnStackSms(input: {
  to: string;
  message: string;
}): Promise<string | undefined> {
  if (!env.SENDCHAMP_API_KEY) return undefined;
  const phone = normalizeCustomerPhone(input.to);
  const response = await fetch("https://api.sendchamp.com/api/v1/sms/send", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.SENDCHAMP_API_KEY}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      message: input.message,
      sender_name: env.SENDCHAMP_SENDER_NAME,
      type: "text",
      to: phone,
      route: env.SENDCHAMP_ROUTE,
      route_id: env.SENDCHAMP_ROUTE,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const result = (await response.json().catch(() => ({}))) as {
    data?: { message_id?: unknown; id?: unknown };
  };
  if (!response.ok)
    throw new Error(`SMS delivery failed (HTTP ${response.status})`);
  const id = result.data?.message_id ?? result.data?.id;
  return typeof id === "string" ? id : undefined;
}

export async function sendEarnStackCampaignWhatsApp(input: {
  to: string;
  subject: string;
  message: string;
}): Promise<string | undefined> {
  const token = env.EARNSTACK_WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = env.EARNSTACK_WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneNumberId) return undefined;
  const response = await fetch(
    `https://graph.facebook.com/v27.0/${encodeURIComponent(phoneNumberId)}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: normalizeCustomerPhone(input.to),
        type: "template",
        template: {
          name: env.EARNSTACK_WHATSAPP_CAMPAIGN_TEMPLATE,
          language: { code: env.EARNSTACK_WHATSAPP_TEMPLATE_LANGUAGE },
          components: [
            {
              type: "body",
              parameters: [
                { type: "text", text: input.subject.slice(0, 1024) },
                { type: "text", text: input.message.slice(0, 1024) },
              ],
            },
          ],
        },
      }),
      signal: AbortSignal.timeout(10_000),
    },
  );
  const result = (await response.json().catch(() => ({}))) as {
    messages?: Array<{ id?: unknown }>;
  };
  if (!response.ok)
    throw new Error(`WhatsApp delivery failed (HTTP ${response.status})`);
  const id = result.messages?.[0]?.id;
  return typeof id === "string" ? id : undefined;
}
