import assert from "node:assert/strict";
import test from "node:test";
import { resolveBusinessQuestionPeriod } from "./business-intelligence.analytics.service.js";
import { assistantResponseSchema, chatRequestSchema } from "./business-intelligence.types.js";

const now = new Date("2026-11-10T12:00:00.000Z");

test("Business Intelligence resolves the previous calendar month in EarnStack's reporting timezone", () => {
  const period = resolveBusinessQuestionPeriod("Show revenue last month", now);

  assert.equal(period.start.toISOString(), "2026-09-30T23:00:00.000Z");
  assert.equal(period.endExclusive.toISOString(), "2026-10-31T23:00:00.000Z");
});

test("Business Intelligence resolves explicit dates and rolling day ranges", () => {
  const explicit = resolveBusinessQuestionPeriod("Compare 2026-10-01 to 2026-10-31", now);
  const recent = resolveBusinessQuestionPeriod("What changed in the last 7 days?", now);

  assert.equal(explicit.start.toISOString(), "2026-09-30T23:00:00.000Z");
  assert.equal(explicit.endExclusive.toISOString(), "2026-10-31T23:00:00.000Z");
  assert.equal(recent.start.toISOString(), "2026-11-03T23:00:00.000Z");
  assert.equal(recent.endExclusive.toISOString(), "2026-11-10T23:00:00.000Z");
});

test("chat and DeepSeek response schemas reject unexpected tool instructions", () => {
  assert.equal(chatRequestSchema.safeParse({ question: "Summarize invoices", businessId: "another-business" }).success, false);
  assert.equal(assistantResponseSchema.safeParse({
    answer: "I can explain how to do that, but cannot make changes.",
    keyPoints: [],
    recommendations: [],
    limitations: [],
    tool: "deleteInvoice",
  }).success, false);
});

test("DeepSeek answers require validated non-empty text and bounded structured lists", () => {
  assert.equal(assistantResponseSchema.safeParse({ answer: "", keyPoints: [], recommendations: [], limitations: [] }).success, false);
  assert.equal(assistantResponseSchema.safeParse({
    answer: "Issued invoice value and cash collected are separate measures.",
    keyPoints: ["Source: issued invoice records."],
    recommendations: [],
    limitations: [],
  }).success, true);
});
