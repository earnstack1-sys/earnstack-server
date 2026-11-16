import express, { Router } from "express";
import { authenticate } from "../middleware/authenticate.js";
import { requireBusinessModule } from "../middleware/require-business-module.js";
import { acceptPublicQuote, cancelInvoice, convertQuote, createInvoice, createPublicLink, createQuote, deleteInvoice, duplicateInvoice, getInvoice, getInvoiceAnalytics, getInvoiceAudit, getInvoicePayments, getInvoicePdf, getPublicInvoice, getPublicInvoicePdf, getPublicQuote, issueInvoice, issueQuote, listInvoiceTemplates, listInvoices, listQuotes, previewInvoicePdf, recordPayment, reviseInvoice, sendInvoice, updateInvoice, updateInvoiceReminders, uploadInvoiceAttachment } from "../controllers/invoice.controller.js";

export const invoiceRouter = Router();
export const publicInvoiceRouter = Router();

publicInvoiceRouter.get("/:token", getPublicInvoice);
publicInvoiceRouter.get("/:token/pdf", getPublicInvoicePdf);
publicInvoiceRouter.get("/quotes/:token", getPublicQuote);
publicInvoiceRouter.post("/quotes/:token/accept", acceptPublicQuote);

invoiceRouter.use(authenticate);
invoiceRouter.use(requireBusinessModule("invoices"));
invoiceRouter.get("/templates", listInvoiceTemplates);
invoiceRouter.post("/attachments", express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: "5mb" }), uploadInvoiceAttachment);
invoiceRouter.get("/quotes", listQuotes);
invoiceRouter.post("/quotes", createQuote);
invoiceRouter.post("/preview", previewInvoicePdf);
invoiceRouter.get("/analytics", getInvoiceAnalytics);
invoiceRouter.get("/", listInvoices);
invoiceRouter.post("/", createInvoice);
invoiceRouter.get("/:id", getInvoice);
invoiceRouter.patch("/:id", updateInvoice);
invoiceRouter.delete("/:id", deleteInvoice);
invoiceRouter.post("/:id/duplicate", duplicateInvoice);
invoiceRouter.post("/:id/issue", issueInvoice);
invoiceRouter.post("/:id/quote/issue", issueQuote);
invoiceRouter.post("/:id/quote/convert", convertQuote);
invoiceRouter.post("/:id/revisions", reviseInvoice);
invoiceRouter.post("/:id/cancel", cancelInvoice);
invoiceRouter.get("/:id/pdf", getInvoicePdf);
invoiceRouter.post("/:id/public-link", createPublicLink);
invoiceRouter.post("/:id/send", sendInvoice);
invoiceRouter.get("/:id/payments", getInvoicePayments);
invoiceRouter.post("/:id/payments", recordPayment);
invoiceRouter.get("/:id/audit", getInvoiceAudit);
invoiceRouter.put("/:id/reminders", updateInvoiceReminders);
