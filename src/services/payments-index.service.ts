import { createHash } from "node:crypto";
import { InvoicePayment } from "../models/InvoicePayment.js";
import { PaymentTransaction } from "../models/PaymentTransaction.js";
import { PaymentAuditLog } from "../models/PaymentAuditLog.js";

/** Additive, repeat-safe migration so historic invoice receipts appear in the central ledger. */
export async function ensurePaymentFoundation(): Promise<void> {
  await Promise.all([PaymentTransaction.createIndexes(), PaymentAuditLog.createIndexes()]);
  const cursor = InvoicePayment.find({ paymentTransactionId: { $exists: false } }).lean().cursor({ batchSize: 200 });
  for await (const payment of cursor) {
    const id = String(payment._id);
    const idempotencyHash = createHash("sha256").update(`legacy-invoice-payment:${id}`).digest("hex");
    const transactionReference = `INV-${id.slice(-18).toUpperCase()}`;
    const transactionData = {
      businessId: payment.businessId, reference: transactionReference, amount: payment.amount, currency: payment.currency,
      method: payment.method, gateway: "manual" as const, sourceType: "invoice", sourceId: payment.invoiceId,
      status: payment.status === "reversed" ? "reversed" as const : "successful" as const,
      verificationStatus: "verified" as const, settlementStatus: "unsettled" as const, transactionFee: 0, netAmount: payment.amount,
      paidAt: payment.paidAt, createdBy: payment.recordedBy, idempotencyHash,
      metadata: { migratedFromInvoicePaymentId: id, originalReference: payment.reference },
    };
    let transaction = await PaymentTransaction.findOne({ idempotencyHash });
    if (!transaction) {
      try { transaction = await PaymentTransaction.create(transactionData); }
      catch (error) { if ((error as { code?: number }).code !== 11000) throw error; transaction = await PaymentTransaction.findOne({ idempotencyHash }); if (!transaction) throw error; }
    }
    await InvoicePayment.updateOne({ _id: payment._id, $or: [{ paymentTransactionId: { $exists: false } }, { paymentTransactionId: transaction._id }] }, { $set: { paymentTransactionId: transaction._id } });
  }
}
