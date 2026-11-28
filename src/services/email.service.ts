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
  if (!env.SENDBYTE_API_KEY) throw new Error("Email service is not configured");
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
      ...(input.text ? { text: input.text } : {}),
      ...(input.attachments?.length ? { attachments: input.attachments } : {}),
    }),
  });
  if (!response.ok) throw new Error("Email could not be delivered");
  const result = await response.json().catch(() => ({})) as { id?: unknown };
  return typeof result.id === "string" ? result.id : undefined;
}

export function escapeEmailHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character] ?? character);
}

export function renderEmail(input: {
  title: string;
  recipientName?: string;
  contentHtml: string;
  businessName?: string;
  action?: { label: string; url: string };
}): string {
  const brandLogo = `${env.CLIENT_APP_URL.replace(/\/$/, "")}/images/earnstack/earnlogo.png`;
  const attribution = input.businessName
    ? `Sent by ${escapeEmailHtml(input.businessName)} through EarnStack.`
    : "Sent by EarnStack.";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeEmailHtml(input.title)}</title></head><body style="margin:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;color:#191d26"><div style="display:none;max-height:0;overflow:hidden">${escapeEmailHtml(input.title)}</div><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f3f4f6;padding:32px 12px"><tr><td align="center"><table role="presentation" width="600" cellspacing="0" cellpadding="0" style="width:100%;max-width:600px;background:#fff;border-radius:12px;overflow:hidden"><tr><td style="background:#ea5808;padding:20px 32px"><img src="${brandLogo}" width="132" alt="EarnStack" style="display:block;width:132px;height:auto;max-height:48px;object-fit:contain"></td></tr><tr><td style="padding:32px"><p style="margin:0 0 10px;color:#737373;font-size:13px">${input.businessName ? `A message from <strong style="color:#191d26">${escapeEmailHtml(input.businessName)}</strong>` : "EarnStack account notification"}</p><h1 style="margin:0 0 20px;font-size:24px;line-height:1.3;color:#191d26">${escapeEmailHtml(input.title)}</h1>${input.recipientName ? `<p style="margin:0 0 16px;font-size:15px;line-height:1.7">Hi ${escapeEmailHtml(input.recipientName)},</p>` : ""}<div style="font-size:15px;line-height:1.7;color:#374151">${input.contentHtml}</div>${input.action ? `<p style="margin:26px 0 8px"><a href="${escapeEmailHtml(input.action.url)}" style="display:inline-block;background:#ea5808;color:#fff;text-decoration:none;font-weight:700;padding:13px 20px;border-radius:7px">${escapeEmailHtml(input.action.label)}</a></p>` : ""}</td></tr><tr><td style="border-top:1px solid #eee;padding:20px 32px;color:#737373;font-size:12px;line-height:1.6">${attribution}<br>EarnStack · Business management, made clearer.</td></tr></table></td></tr></table></body></html>`;
}

export function businessEmailFrom(businessName: string): string {
  const address = env.SENDBYTE_FROM.match(/<([^<>]+)>/)?.[1] ?? env.SENDBYTE_FROM;
  const displayName = `${businessName.replace(/[\r\n"<>]/g, "").trim() || "Your business"} via EarnStack`;
  return `"${displayName}" <${address}>`;
}
