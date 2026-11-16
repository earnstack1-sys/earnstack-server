import { env } from "../config/env.js";

export interface ContactMessage {
  name: string;
  email: string;
  business?: string;
  role?: string;
  message: string;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

export async function deliverContactMessage(input: ContactMessage): Promise<void> {
  if (!env.RESEND_API_KEY) throw new Error("Contact email service is not configured");
  const name = escapeHtml(input.name);
  const email = escapeHtml(input.email);
  const business = input.business ? `<p><strong>Business:</strong> ${escapeHtml(input.business)}</p>` : "";
  const role = input.role ? `<p><strong>Role:</strong> ${escapeHtml(input.role)}</p>` : "";
  const message = escapeHtml(input.message).replace(/\r?\n/g, "<br />");

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [env.CONTACT_EMAIL],
      reply_to: input.email,
      subject: "New Contact Message – EarnStack",
      html: `<div style="max-width:600px;margin:0 auto;font-family:Arial,sans-serif;background:#fff;border-radius:8px;overflow:hidden;border:1px solid #eee"><div style="background:#ea580c;padding:16px;color:#fff;text-align:center;font-size:20px;font-weight:bold">EarnStack Contact Message</div><div style="padding:20px;color:#111"><p><strong>Name:</strong> ${name}</p><p><strong>Email:</strong> ${email}</p>${business}${role}<hr style="margin:20px 0"/><p style="font-weight:bold">Message:</p><p style="line-height:1.6">${message}</p></div><div style="background:#f9fafb;padding:12px;text-align:center;font-size:12px;color:#555">© ${new Date().getFullYear()} EarnStack. All rights reserved.</div></div>`,
    }),
  });
  if (!response.ok) throw new Error("Contact email could not be delivered");
}
