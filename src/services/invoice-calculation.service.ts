import { z } from "zod";

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const partySchema = z.object({
  name: z.string().trim().min(1).max(160),
  contactName: z.string().trim().max(160).optional(),
  email: z.string().trim().email().max(254).optional().or(z.literal("")),
  phone: z.string().trim().max(50).optional(),
  address: z.string().trim().max(500).optional(),
  website: z.string().trim().max(300).optional(),
  taxId: z.string().trim().max(100).optional(),
  registrationNumber: z.string().trim().max(100).optional(),
  logo: z.string().url().max(2000).refine((value) => {
    try {
      return new URL(value).hostname === "res.cloudinary.com";
    } catch {
      return false;
    }
  }, "Logo must be hosted on the configured Cloudinary image host").optional().or(z.literal("")),
});

const itemSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(1000).optional().default(""),
  quantity: z.number().finite().positive().max(1_000_000),
  unit: z.string().trim().max(40).optional().default("unit"),
  unitPrice: z.number().finite().min(0).max(1_000_000_000),
  discountType: z.enum(["amount", "percent"]).optional().default("amount"),
  discountValue: z.number().finite().min(0).max(1_000_000_000).optional().default(0),
  taxName: z.string().trim().max(80).optional().default(""),
  taxRate: z.number().finite().min(0).max(100).optional().default(0),
  taxInclusive: z.boolean().optional().default(false),
});

const adjustmentSchema = z.object({
  kind: z.enum(["discount", "tax", "shipping", "charge"]),
  name: z.string().trim().min(1).max(120),
  valueType: z.enum(["amount", "percent"]).optional().default("amount"),
  value: z.number().finite().min(0).max(1_000_000_000),
}).superRefine((value, ctx) => {
  if (value.valueType === "percent" && value.value > 100) {
    ctx.addIssue({ code: "custom", path: ["value"], message: "Percentage cannot exceed 100" });
  }
  if (value.kind !== "discount" && value.valueType === "percent" && value.kind !== "tax") {
    ctx.addIssue({ code: "custom", path: ["valueType"], message: "Shipping and charges must use a fixed amount" });
  }
});
const invoiceAttachmentSchema = z.object({
  id: z.string().min(1).max(80),
  filename: z.string().trim().min(1).max(180),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  url: z.string().url().max(2000).refine((value) => { try { const url = new URL(value); return url.protocol === "https:" && url.hostname === "res.cloudinary.com"; } catch { return false; } }, "Invoice images must be stored on Cloudinary"),
  caption: z.string().trim().max(240).optional().default(""),
  displaySize: z.enum(["small", "medium", "large"]).optional().default("medium"),
});

export const designSchema = z.object({
  primaryColor: hex.optional(),
  secondaryColor: hex.optional(),
  accentColor: hex.optional(),
  backgroundColor: hex.optional(),
  textColor: hex.optional(),
  fontFamily: z.enum(["Helvetica", "Times-Roman", "Courier"]).optional(),
  logoPlacement: z.enum(["left", "right", "center"]).optional(),
  tableStyle: z.enum(["lined", "striped", "minimal", "boxed"]).optional(),
  borderStyle: z.enum(["none", "solid", "double"]).optional(),
  footerStyle: z.enum(["plain", "band", "split"]).optional(),
  showPaidStamp: z.boolean().optional(),
  stampColor: hex.optional(),
});

export const invoiceDraftSchema = z.object({
  title: z.string().trim().min(1).max(160).default("Invoice"),
  purchaseOrderNumber: z.string().trim().max(100).optional().default(""),
  customerId: z.string().regex(/^[a-fA-F0-9]{24}$/).optional().or(z.literal("")),
  customerSnapshot: partySchema,
  senderSnapshot: partySchema,
  issueDate: z.coerce.date(),
  dueDate: z.coerce.date(),
  dueTerms: z.string().trim().max(60).optional().default("Due on receipt"),
  currency: z.enum(["NGN", "USD", "GBP", "EUR", "CAD", "AUD", "GHS", "KES", "ZAR"]),
  items: z.array(itemSchema).min(1).max(100),
  adjustments: z.array(adjustmentSchema).max(20).optional().default([]),
  templateId: z.string().trim().min(1).max(80).default("classic-01"),
  designConfiguration: designSchema.optional().default({}),
  paymentInstructions: z.object({
    methods: z.array(z.enum(["bank_transfer", "cash", "card", "online", "mobile_money", "other"])).max(6).optional().default([]),
    bankName: z.string().trim().max(160).optional().default(""),
    accountName: z.string().trim().max(160).optional().default(""),
    accountNumber: z.string().trim().max(80).optional().default(""),
    reference: z.string().trim().max(160).optional().default(""),
    instructions: z.string().trim().max(2000).optional().default(""),
    paymentLink: z.string().url().max(2000).refine((value) => {
      try {
        return new URL(value).protocol === "https:";
      } catch {
        return false;
      }
    }, "Payment links must use HTTPS").optional().or(z.literal("")),
  }).optional().default({ methods: [], bankName: "", accountName: "", accountNumber: "", reference: "", instructions: "" }),
  signatureData: z.string().max(1_000_000).optional().default(""),
  attachments: z.array(invoiceAttachmentSchema).max(4).optional().default([]),
  paymentStatus: z.enum(["unpaid", "partially_paid", "paid"]).optional().default("unpaid"),
  amountPaid: z.number().finite().min(0).optional().default(0),
  paidAt: z.coerce.date().optional(),
  paymentMethod: z.string().trim().max(80).optional().default(""),
  notes: z.string().max(5000).optional().default(""),
  terms: z.string().max(5000).optional().default(""),
  footerText: z.string().max(1000).optional().default(""),
}).refine((value) => value.dueDate >= value.issueDate, { path: ["dueDate"], message: "Due date cannot be before the issue date" })
  .refine((value) => new Set(value.attachments.map((attachment) => attachment.id)).size === value.attachments.length, { path: ["attachments"], message: "Invoice attachment identifiers must be unique" });

export type InvoiceDraftInput = z.infer<typeof invoiceDraftSchema>;
export type CalculatedInvoice = ReturnType<typeof calculateInvoice>;

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function discountAmount(type: "amount" | "percent", value: number, base: number): number {
  return roundMoney(Math.min(base, type === "percent" ? base * value / 100 : value));
}

export function calculateInvoice(input: InvoiceDraftInput) {
  const items = input.items.map((item) => {
    const lineSubtotal = roundMoney(item.quantity * item.unitPrice);
    const lineDiscount = discountAmount(item.discountType, item.discountValue, lineSubtotal);
    const afterDiscount = roundMoney(lineSubtotal - lineDiscount);
    const rate = item.taxRate / 100;
    const lineTax = item.taxInclusive && rate > 0
      ? roundMoney(afterDiscount - afterDiscount / (1 + rate))
      : roundMoney(afterDiscount * rate);
    const lineTotal = item.taxInclusive ? afterDiscount : roundMoney(afterDiscount + lineTax);
    return { ...item, lineSubtotal, lineDiscount, lineTax, lineTotal };
  });
  const subtotal = roundMoney(items.reduce((sum, item) => sum + item.lineSubtotal, 0));
  const itemDiscountTotal = roundMoney(items.reduce((sum, item) => sum + item.lineDiscount, 0));
  const itemTaxTotal = roundMoney(items.reduce((sum, item) => sum + item.lineTax, 0));
  let currentTotal = roundMoney(items.reduce((sum, item) => sum + item.lineTotal, 0));
  let invoiceDiscountTotal = 0;
  let taxTotal = itemTaxTotal;
  let shippingTotal = 0;
  let additionalChargesTotal = 0;
  const adjustments = input.adjustments.map((adjustment) => {
    const amount = discountAmount(adjustment.valueType, adjustment.value, currentTotal);
    if (adjustment.kind === "discount") {
      invoiceDiscountTotal = roundMoney(invoiceDiscountTotal + amount);
      currentTotal = roundMoney(currentTotal - amount);
    } else if (adjustment.kind === "tax") {
      taxTotal = roundMoney(taxTotal + amount);
      currentTotal = roundMoney(currentTotal + amount);
    } else if (adjustment.kind === "shipping") {
      shippingTotal = roundMoney(shippingTotal + amount);
      currentTotal = roundMoney(currentTotal + amount);
    } else {
      additionalChargesTotal = roundMoney(additionalChargesTotal + amount);
      currentTotal = roundMoney(currentTotal + amount);
    }
    return { ...adjustment, amount };
  });
  if (!Number.isFinite(currentTotal) || currentTotal > 1_000_000_000_000) {
    throw new Error("Invoice total exceeds the supported amount");
  }
  const total = roundMoney(currentTotal);
  const amountPaid = input.paymentStatus === "paid" ? total : roundMoney(input.amountPaid ?? 0);
  const effectivePaid = input.paymentStatus === "paid" ? total : amountPaid;
  return {
    items, adjustments, subtotal, itemDiscountTotal, invoiceDiscountTotal,
    taxTotal, shippingTotal, additionalChargesTotal,
    total, amountPaid: effectivePaid, amountDue: roundMoney(total - effectivePaid),
  };
}

export function effectivePaymentStatus(invoice: {
  documentStatus: string;
  dueDate: Date | string;
  amountDue: number;
  paymentStatus: string;
}, now = new Date()): string {
  if (invoice.paymentStatus === "paid" || invoice.amountDue <= 0) return "paid";
  if (invoice.documentStatus === "draft") return "draft";
  if (["cancelled", "void"].includes(invoice.documentStatus)) return invoice.documentStatus;
  if (new Date(invoice.dueDate).getTime() < now.getTime()) return "overdue";
  return invoice.paymentStatus === "partially_paid" ? "partially_paid" : "unpaid";
}

export function formatInvoiceMoney(amount: number, currency: string, locale = "en-NG"): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
}
