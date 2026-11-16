import type { Types } from "mongoose";
import { InvoiceAudit } from "../models/InvoiceAudit.js";

export async function recordInvoiceAudit(input: {
  invoiceId: string | Types.ObjectId;
  businessId: string | Types.ObjectId;
  actorId?: string | Types.ObjectId;
  action: string;
  details?: Record<string, unknown>;
}): Promise<void> {
  await InvoiceAudit.create(input);
}
