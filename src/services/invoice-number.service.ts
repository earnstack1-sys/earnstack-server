import { InvoiceSequence } from "../models/InvoiceSequence.js";

export async function issueNextInvoiceNumber(businessId: string, now = new Date(), alternatePrefix?: string): Promise<string> {
  const sequence = await InvoiceSequence.findOneAndUpdate(
    { businessId },
    { $inc: { nextValue: 1 }, $setOnInsert: { businessId, prefix: "INV", includeYear: true, padding: 4 } },
    { new: false, upsert: true, setDefaultsOnInsert: true, includeResultMetadata: false },
  );
  const value = sequence?.nextValue ?? 1;
  const prefix = sequence?.prefix ?? "INV";
  const includeYear = sequence?.includeYear ?? true;
  const padding = sequence?.padding ?? 4;
  const year = includeYear ? `${now.getFullYear()}-` : "";
  return `${alternatePrefix ?? prefix}-${year}${String(value).padStart(padding, "0")}`;
}

export async function readInvoiceNumbering(businessId: string) {
  const sequence = await InvoiceSequence.findOne().where("businessId").equals(businessId).lean();
  return {
    prefix: sequence?.prefix ?? "INV",
    includeYear: sequence?.includeYear ?? true,
    padding: sequence?.padding ?? 4,
    nextNumber: sequence?.nextValue ?? 1,
  };
}

export async function updateInvoiceNumbering(businessId: string, input: { prefix: string; includeYear: boolean; padding: number }) {
  const sequence = await InvoiceSequence.findOneAndUpdate(
    { businessId },
    { $set: { prefix: input.prefix, includeYear: input.includeYear, padding: input.padding }, $setOnInsert: { nextValue: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true, includeResultMetadata: false },
  );
  return { prefix: sequence.prefix, includeYear: sequence.includeYear, padding: sequence.padding, nextNumber: sequence.nextValue };
}
