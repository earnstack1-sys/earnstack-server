import assert from "node:assert/strict";
import test from "node:test";
import { calculateInvoice, invoiceDraftSchema } from "./invoice-calculation.service.js";
import { builtInInvoiceTemplates } from "./invoice-template.catalog.js";

function draft(overrides: Record<string, unknown> = {}) {
  return invoiceDraftSchema.parse({
    title: "Invoice",
    customerSnapshot: { name: "Customer" },
    senderSnapshot: { name: "Business" },
    issueDate: "2026-01-01",
    dueDate: "2026-01-10",
    currency: "NGN",
    items: [{ name: "Service", quantity: 1, unitPrice: 100 }],
    ...overrides,
  });
}

test("calculates standard line tax and total", () => {
  const result = calculateInvoice(draft({ items: [{ name: "Service", quantity: 2, unitPrice: 100, taxRate: 7.5 }] }));
  assert.equal(result.subtotal, 200);
  assert.equal(result.taxTotal, 15);
  assert.equal(result.total, 215);
  assert.equal(result.amountDue, 215);
});

test("keeps tax-inclusive total unchanged while extracting tax", () => {
  const result = calculateInvoice(draft({ items: [{ name: "Service", quantity: 1, unitPrice: 110, taxRate: 10, taxInclusive: true }] }));
  assert.equal(result.items[0]?.lineTax, 10);
  assert.equal(result.total, 110);
});

test("applies invoice discount, tax and shipping in order", () => {
  const result = calculateInvoice(draft({ adjustments: [
    { kind: "discount", name: "Discount", valueType: "percent", value: 10 },
    { kind: "tax", name: "VAT", valueType: "percent", value: 10 },
    { kind: "shipping", name: "Delivery", value: 5 },
  ] }));
  assert.equal(result.invoiceDiscountTotal, 10);
  assert.equal(result.taxTotal, 9);
  assert.equal(result.shippingTotal, 5);
  assert.equal(result.total, 104);
});

test("rejects invalid due dates and discount percentages", () => {
  assert.throws(() => draft({ dueDate: "2025-12-31" }));
  assert.throws(() => draft({ adjustments: [{ kind: "discount", name: "Discount", valueType: "percent", value: 101 }] }));
});

test("accepts empty optional logo and payment URLs in invoice drafts", () => {
  const result = invoiceDraftSchema.safeParse({
    title: "Invoice",
    customerSnapshot: { name: "Customer", logo: "" },
    senderSnapshot: { name: "Business", logo: "" },
    issueDate: "2026-01-01",
    dueDate: "2026-01-10",
    currency: "NGN",
    items: [{ name: "Service", quantity: 1, unitPrice: 100 }],
    paymentInstructions: { paymentLink: "" },
  });
  assert.equal(result.success, true);
});

test("ships 24 unique selectable invoice layouts", () => {
  assert.equal(builtInInvoiceTemplates.length, 24);
  assert.equal(new Set(builtInInvoiceTemplates.map((template) => template.id)).size, 24);
  assert.ok(builtInInvoiceTemplates.some((template) => template.id === "signal"));
});
