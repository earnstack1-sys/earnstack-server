import mongoose, { Schema, Types, model } from "mongoose";

export type InvoiceDocumentStatus = "draft" | "issued" | "cancelled" | "void";
export type InvoicePaymentStatus = "unpaid" | "partially_paid" | "paid";

export interface InvoiceSnapshot {
  businessId: Types.ObjectId;
  documentKind: "invoice" | "quote";
  quoteStatus?: "draft" | "sent" | "approved" | "declined" | "converted";
  reminderSettings?: { enabled: boolean; daysBefore: number[]; overdueEnabled: boolean; channel: "email" };
  lastReminderAt?: Date;
  invoiceNumber?: string;
  title: string;
  purchaseOrderNumber?: string;
  customerId?: Types.ObjectId;
  customerSnapshot: Record<string, unknown>;
  cashbackSnapshot?: { balance: number; currency: string; asOf: Date };
  senderSnapshot: Record<string, unknown>;
  issueDate: Date;
  dueDate: Date;
  dueTerms: string;
  currency: string;
  items: Array<Record<string, unknown>>;
  adjustments: Array<Record<string, unknown>>;
  subtotal: number;
  itemDiscountTotal: number;
  invoiceDiscountTotal: number;
  taxTotal: number;
  shippingTotal: number;
  additionalChargesTotal: number;
  total: number;
  amountPaid: number;
  amountDue: number;
  documentStatus: InvoiceDocumentStatus;
  paymentStatus: InvoicePaymentStatus;
  templateId: string;
  designConfiguration: Record<string, unknown>;
  paymentInstructions: Record<string, unknown>;
  signatureData?: string;
  paidAt?: Date;
  paymentMethod?: string;
  attachments: Array<Record<string, unknown>>;
  notes?: string;
  terms?: string;
  footerText?: string;
  publicTokenHash?: string;
  publicTokenHashes?: string[];
  createdBy: Types.ObjectId;
  updatedBy: Types.ObjectId;
  issuedAt?: Date;
  sentAt?: Date;
  cancelledAt?: Date;
  cancelledReason?: string;
  revision: number;
  revisionHistory: any[];
  createdAt: Date;
  updatedAt: Date;
}

const PartySnapshotSchema = new Schema({}, { _id: false, strict: false });
const InvoiceItemSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 160 },
  description: { type: String, trim: true, maxlength: 1000 },
  quantity: { type: Number, required: true, min: 0.0001 },
  unit: { type: String, trim: true, maxlength: 40, default: "unit" },
  unitPrice: { type: Number, required: true, min: 0 },
  discountType: { type: String, enum: ["amount", "percent"], default: "amount" },
  discountValue: { type: Number, min: 0, default: 0 },
  taxName: { type: String, trim: true, maxlength: 80 },
  taxRate: { type: Number, min: 0, max: 100, default: 0 },
  taxInclusive: { type: Boolean, default: false },
  lineSubtotal: { type: Number, required: true, min: 0 },
  lineDiscount: { type: Number, required: true, min: 0 },
  lineTax: { type: Number, required: true, min: 0 },
  lineTotal: { type: Number, required: true, min: 0 },
}, { _id: false });

const AdjustmentSchema = new Schema({
  kind: { type: String, enum: ["discount", "tax", "shipping", "charge"], required: true },
  name: { type: String, trim: true, maxlength: 120, required: true },
  valueType: { type: String, enum: ["amount", "percent"], default: "amount" },
  value: { type: Number, min: 0, required: true },
  amount: { type: Number, min: 0, required: true },
}, { _id: false });

const DesignSchema = new Schema({
  primaryColor: { type: String, default: "#183B35" },
  secondaryColor: { type: String, default: "#E8F0ED" },
  accentColor: { type: String, default: "#D97941" },
  backgroundColor: { type: String, default: "#FFFFFF" },
  textColor: { type: String, default: "#1C2724" },
  fontFamily: { type: String, enum: ["Helvetica", "Times-Roman", "Courier"], default: "Helvetica" },
  logoPlacement: { type: String, enum: ["left", "right", "center"], default: "left" },
  tableStyle: { type: String, enum: ["lined", "striped", "minimal", "boxed"], default: "lined" },
  borderStyle: { type: String, enum: ["none", "solid", "double"], default: "solid" },
  footerStyle: { type: String, enum: ["plain", "band", "split"], default: "plain" },
  showPaidStamp: { type: Boolean, default: true },
  stampColor: { type: String, default: "#18845B" },
}, { _id: false });

const InvoiceSchema = new Schema<InvoiceSnapshot>({
  businessId: { type: Schema.Types.ObjectId, ref: "Business", required: true, index: true },
  documentKind: { type: String, enum: ["invoice", "quote"], default: "invoice", index: true },
  quoteStatus: { type: String, enum: ["draft", "sent", "approved", "declined", "converted"] },
  reminderSettings: { type: new Schema({ enabled: { type: Boolean, default: false }, daysBefore: { type: [Number], default: [3, 1] }, overdueEnabled: { type: Boolean, default: true }, channel: { type: String, enum: ["email"], default: "email" } }, { _id: false }), default: () => ({}) },
  lastReminderAt: Date,
  invoiceNumber: { type: String, trim: true, maxlength: 80 },
  title: { type: String, trim: true, maxlength: 160, default: "Invoice" },
  purchaseOrderNumber: { type: String, trim: true, maxlength: 100 },
  customerId: { type: Schema.Types.ObjectId, ref: "User", index: true },
  customerSnapshot: { type: PartySnapshotSchema, required: true },
  cashbackSnapshot: { type: new Schema({ balance: { type: Number, required: true, min: 0 }, currency: { type: String, required: true, minlength: 3, maxlength: 3 }, asOf: { type: Date, required: true } }, { _id: false }) },
  senderSnapshot: { type: PartySnapshotSchema, required: true },
  issueDate: { type: Date, required: true },
  dueDate: { type: Date, required: true },
  dueTerms: { type: String, trim: true, maxlength: 60, default: "Due on receipt" },
  currency: { type: String, uppercase: true, minlength: 3, maxlength: 3, required: true },
  items: { type: [InvoiceItemSchema], required: true, validate: [(v: unknown[]) => v.length > 0 && v.length <= 100, "Invoice must contain 1 to 100 items"] },
  adjustments: { type: [AdjustmentSchema], default: [] },
  subtotal: { type: Number, required: true, min: 0 },
  itemDiscountTotal: { type: Number, required: true, min: 0 },
  invoiceDiscountTotal: { type: Number, required: true, min: 0 },
  taxTotal: { type: Number, required: true, min: 0 },
  shippingTotal: { type: Number, required: true, min: 0 },
  additionalChargesTotal: { type: Number, required: true, min: 0 },
  total: { type: Number, required: true, min: 0 },
  amountPaid: { type: Number, default: 0, min: 0 },
  amountDue: { type: Number, required: true, min: 0 },
  documentStatus: { type: String, enum: ["draft", "issued", "cancelled", "void"], default: "draft", index: true },
  paymentStatus: { type: String, enum: ["unpaid", "partially_paid", "paid"], default: "unpaid", index: true },
  templateId: { type: String, trim: true, default: "classic-01" },
  designConfiguration: { type: DesignSchema, default: () => ({}) },
  paymentInstructions: { type: PartySnapshotSchema, default: () => ({}) },
  signatureData: { type: String, maxlength: 1_000_000 },
  paidAt: Date,
  paymentMethod: { type: String, trim: true, maxlength: 80 },
  notes: { type: String, maxlength: 5000 },
  terms: { type: String, maxlength: 5000 },
  footerText: { type: String, maxlength: 1000 },
  attachments: { type: [new Schema({
    id: { type: String, required: true, maxlength: 80 },
    filename: { type: String, required: true, maxlength: 180 },
    mimeType: { type: String, enum: ["image/jpeg", "image/png", "image/webp"], required: true },
    url: { type: String, required: true, maxlength: 2000 },
    caption: { type: String, maxlength: 240, default: "" },
    displaySize: { type: String, enum: ["small", "medium", "large"], default: "medium" },
    createdAt: { type: Date, default: Date.now },
  }, { _id: false })], default: [] },
  publicTokenHash: { type: String, select: false },
  publicTokenHashes: { type: [String], select: false, default: [] },
  createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  updatedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  issuedAt: Date,
  sentAt: Date,
  cancelledAt: Date,
  cancelledReason: { type: String, maxlength: 1000 },
  revision: { type: Number, default: 0, min: 0 },
  revisionHistory: { type: [Schema.Types.Mixed], default: [] } as any,
}, { timestamps: true, collection: "invoices" });

InvoiceSchema.index({ businessId: 1, invoiceNumber: 1 }, { unique: true, partialFilterExpression: { invoiceNumber: { $type: "string" } } });
InvoiceSchema.index({ businessId: 1, dueDate: 1, documentStatus: 1 });
InvoiceSchema.index({ businessId: 1, customerId: 1, createdAt: -1 });
InvoiceSchema.index({ publicTokenHash: 1 }, { sparse: true });

export const Invoice = (mongoose.models.Invoice as mongoose.Model<InvoiceSnapshot> | undefined) ?? model<InvoiceSnapshot>("Invoice", InvoiceSchema);
