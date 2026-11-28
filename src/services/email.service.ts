import { env } from "../config/env.js";

export async function sendEmail(input: {
  to: string;
  from?: string;
  replyTo?: string;
  subject: string;
  html: string;
  text?: string;
  attachments?: Array<{
    filename: string;
    content: string;
    content_type: string;
  }>;
}): Promise<string | undefined> {
  if (!env.RESEND_API_KEY)
    throw new Error("Resend transactional email is not configured");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: input.from ?? env.EMAIL_FROM,
      ...(input.replyTo ? { reply_to: input.replyTo } : {}),
      to: [input.to],
      subject: input.subject,
      html: input.html,
      ...(input.text ? { text: input.text } : {}),
      ...(input.attachments?.length ? { attachments: input.attachments } : {}),
    }),
  });
  const payload = (await response.json().catch(() => ({}))) as {
    id?: unknown;
    error?: { message?: unknown };
  };
  if (!response.ok) {
    const reason =
      typeof payload.error?.message === "string"
        ? payload.error.message
        : `HTTP ${response.status}`;
    throw new Error(`Resend email delivery failed: ${reason}`);
  }
  const result = payload;
  return typeof result.id === "string" ? result.id : undefined;
}

/** Marketing campaign delivery stays on SendByte; account and transactional mail use Resend. */
export async function sendCampaignEmail(input: {
  to: string;
  from?: string;
  replyTo?: string;
  subject: string;
  html: string;
}): Promise<string | undefined> {
  if (!env.SENDBYTE_API_KEY)
    throw new Error("Campaign email delivery is not configured");
  const response = await fetch("https://api.sendbyte.africa/v1/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.SENDBYTE_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: input.from ?? env.SENDBYTE_FROM,
      ...(input.replyTo ? { reply_to: input.replyTo } : {}),
      to: input.to,
      subject: input.subject,
      html: input.html,
    }),
  });
  const result = (await response.json().catch(() => ({}))) as {
    id?: unknown;
    message?: unknown;
  };
  if (!response.ok) {
    const reason =
      typeof result.message === "string"
        ? result.message
        : `HTTP ${response.status}`;
    throw new Error(`SendByte campaign email delivery failed: ${reason}`);
  }
  return typeof result.id === "string" ? result.id : undefined;
}

export function escapeEmailHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character] ?? character,
  );
}

export function renderEmail(input: {
  title: string;
  recipientName?: string;
  contentHtml: string;
  businessName?: string;
  action?: { label: string; url: string };
  unsubscribeUrl?: string;
}): string {
  const appUrl = new URL(env.CLIENT_APP_URL);
  const isLocalHost =
    appUrl.protocol !== "https:" ||
    ["localhost", "127.0.0.1", "0.0.0.0", "::1"].includes(appUrl.hostname) ||
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(appUrl.hostname);
  const brandLogo = isLocalHost
    ? "https://www.earnstack.ng/images/earnstack/earnlogo.png"
    : new URL("/images/earnstack/earnlogo.png", appUrl).toString();
  const attribution = input.businessName
    ? `Sent by ${escapeEmailHtml(input.businessName)} through EarnStack.`
    : "Sent by EarnStack.";
  const unsubscribe = input.unsubscribeUrl
    ? `<br><a href="${escapeEmailHtml(input.unsubscribeUrl)}" style="color:#68645d;text-decoration:underline">Unsubscribe from campaign emails</a>`
    : "";

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"><title>${escapeEmailHtml(input.title)}</title></head>
<body style="margin:0;padding:0;background:#f2f0ec;font-family:Arial,Helvetica,sans-serif;color:#191d26">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeEmailHtml(input.title)}${input.businessName ? ` · From ${escapeEmailHtml(input.businessName)}` : ""}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f2f0ec;padding:34px 12px"><tr><td align="center">
    <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #e8e4dd;border-radius:16px;overflow:hidden">
      <tr><td style="background:#ea5808;padding:15px 24px">
        <table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td style="background:#ffffff;border-radius:8px;padding:5px 9px;color:#191d26;font-size:16px;font-weight:bold;line-height:1">
          <img src="${brandLogo}" width="150" height="34" alt="EarnStack" style="display:block;width:150px;height:34px;border:0;color:#191d26;font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:bold;line-height:34px;text-decoration:none">
        </td></tr></table>
      </td></tr>
      <tr><td style="padding:32px 32px 28px">
        ${input.businessName ? `<p style="margin:0 0 9px;color:#bd4c24;font-size:12px;font-weight:bold;letter-spacing:1.2px;text-transform:uppercase">A message from ${escapeEmailHtml(input.businessName)}</p>` : `<p style="margin:0 0 9px;color:#bd4c24;font-size:12px;font-weight:bold;letter-spacing:1.2px;text-transform:uppercase">EarnStack account update</p>`}
        <h1 style="margin:0 0 20px;color:#191d26;font-family:Georgia,'Times New Roman',serif;font-size:28px;font-weight:normal;line-height:1.2">${escapeEmailHtml(input.title)}</h1>
        ${input.recipientName ? `<p style="margin:0 0 16px;color:#353943;font-size:15px;line-height:1.7">Hello ${escapeEmailHtml(input.recipientName)},</p>` : ""}
        <div style="color:#424650;font-size:15px;line-height:1.75">${input.contentHtml}</div>
        ${input.action ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin-top:24px"><tr><td bgcolor="#ea5808" style="border-radius:8px"><a href="${escapeEmailHtml(input.action.url)}" style="display:inline-block;padding:13px 20px;color:#ffffff;font-size:14px;font-weight:bold;text-decoration:none">${escapeEmailHtml(input.action.label)}</a></td></tr></table>` : ""}
      </td></tr>
      <tr><td style="border-top:1px solid #eeeae4;background:#fbfaf8;padding:19px 32px;color:#686b72;font-size:12px;line-height:1.7">${attribution}<br>EarnStack · Business management, made clearer.${unsubscribe}</td></tr>
    </table>
  </td></tr></table>
</body></html>`;
}

export function businessEmailFrom(businessName: string): string {
  const address = env.EMAIL_FROM.match(/<([^<>]+)>/)?.[1] ?? env.EMAIL_FROM;
  const displayName = `${businessName.replace(/[\r\n"<>]/g, "").trim() || "Your business"} via EarnStack`;
  return `"${displayName}" <${address}>`;
}

export function businessCampaignEmailFrom(businessName: string): string {
  const address =
    env.SENDBYTE_FROM.match(/<([^<>]+)>/)?.[1] ?? env.SENDBYTE_FROM;
  const displayName = `${businessName.replace(/[\r\n"<>]/g, "").trim() || "Your business"} via EarnStack`;
  return `"${displayName}" <${address}>`;
}
