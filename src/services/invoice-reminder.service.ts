import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { Invoice } from "../models/Invoice.js";
import { recordInvoiceAudit } from "./invoice-audit.service.js";

export async function processInvoiceReminders(now = new Date()): Promise<void> {
  if (!env.RESEND_API_KEY) return;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const invoices = await Invoice.find({ documentKind: "invoice", documentStatus: "issued", paymentStatus: { $in: ["unpaid", "partially_paid"] }, "reminderSettings.enabled": true, "customerSnapshot.email": { $type: "string", $ne: "" }, $or: [{ lastReminderAt: { $lt: startOfToday } }, { lastReminderAt: { $exists: false } }] }).limit(100);
  for (const invoice of invoices) {
    const daysUntilDue = Math.ceil((new Date(invoice.dueDate).setHours(0,0,0,0) - startOfToday.getTime()) / 86_400_000);
    const settings = invoice.reminderSettings ?? { enabled: false, daysBefore: [], overdueEnabled: true, channel: "email" };
    const eligible = daysUntilDue >= 0 ? settings.daysBefore.includes(daysUntilDue) : settings.overdueEnabled;
    if (!eligible) continue;
    const amount = new Intl.NumberFormat("en-NG", { style: "currency", currency: invoice.currency }).format(invoice.amountDue);
    const dueLabel = daysUntilDue < 0 ? `${Math.abs(daysUntilDue)} days overdue` : daysUntilDue === 0 ? "due today" : `due in ${daysUntilDue} days`;
    try {
      const response = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: env.EMAIL_FROM, to: [invoice.customerSnapshot.email], subject: `Payment reminder: ${invoice.invoiceNumber} is ${dueLabel}`, text: `Hello ${invoice.customerSnapshot.name},\n\nThis is a reminder that invoice ${invoice.invoiceNumber} for ${amount} is ${dueLabel}.\n\n${invoice.senderSnapshot.name}` }) });
      if (!response.ok) { logger.warn({ invoiceId: invoice._id, status: response.status }, "Invoice reminder delivery failed"); continue; }
      invoice.lastReminderAt = now; await invoice.save();
      await recordInvoiceAudit({ invoiceId: invoice._id, businessId: invoice.businessId, action: "reminder_sent", details: { daysUntilDue } });
    } catch (error) { logger.error({ err: error, invoiceId: invoice._id }, "Invoice reminder failed"); }
  }
}
