import assert from "node:assert/strict";
import test from "node:test";
import mongoose from "mongoose";
import { z } from "zod";
import { ApiError } from "../utils/ApiError.js";
import { normalizeError } from "./errorHandler.js";

test("keeps stable codes and field errors for known API errors", () => {
  const result = normalizeError(new ApiError(409, "Phone is already used.", "CUSTOMER_PHONE_ALREADY_EXISTS", { field: "phone" }));
  assert.equal(result.status, 409);
  assert.equal(result.code, "CUSTOMER_PHONE_ALREADY_EXISTS");
  assert.equal(result.field, "phone");
  assert.equal(result.message, "Phone is already used.");
});

test("returns all readable field errors from Zod validation", () => {
  const parsed = z.object({ email: z.email(), name: z.string().min(1), phone: z.string().min(1) }).safeParse({ email: "bad", name: "", phone: "" });
  assert.equal(parsed.success, false);
  if (parsed.success) return;
  const result = normalizeError(parsed.error);
  assert.equal(result.status, 400);
  assert.equal(result.code, "VALIDATION_ERROR");
  assert.deepEqual(Object.keys(result.errors ?? {}).sort(), ["email", "name", "phone"]);
  assert.match(result.errors?.email ?? "", /valid email/i);
});

test("translates a Mongo duplicate email conflict without exposing driver text", () => {
  const result = normalizeError({ code: 11000, keyPattern: { email: 1 }, message: "E11000 duplicate key error collection=db.users" });
  assert.equal(result.status, 409);
  assert.equal(result.message, "This email address is already in use. Check the existing record or use a different email.");
  assert.doesNotMatch(result.message, /E11000|collection=/);
});

test("maps product and invoice duplicate indexes to stable field-specific codes", () => {
  const sku = normalizeError({ code: 11000, keyPattern: { businessId: 1, identifierKeys: 1 }, keyValue: { businessId: "b1", identifierKeys: "sku:abc" } });
  assert.equal(sku.code, "PRODUCT_SKU_ALREADY_EXISTS");
  assert.equal(sku.field, "sku");
  const invoice = normalizeError({ code: 11000, keyPattern: { businessId: 1, invoiceNumber: 1 }, keyValue: { businessId: "b1", invoiceNumber: "INV-1" } });
  assert.equal(invoice.code, "INVOICE_NUMBER_ALREADY_EXISTS");
  assert.equal(invoice.field, "invoiceNumber");
});

test("does not expose arbitrary ApiError details to API consumers", () => {
  const result = normalizeError(new ApiError(409, "Conflict", "RESOURCE_CONFLICT", { details: { database: "private-db-name" } }));
  assert.equal("details" in result, false);
});

test("maps invalid Mongo identifiers and hides unknown server exceptions", () => {
  const cast = normalizeError(new mongoose.Error.CastError("ObjectId", "bad-id", "customerId"));
  assert.equal(cast.code, "INVALID_IDENTIFIER");
  const unknown = normalizeError(new Error("MongoServerError: private database detail"));
  assert.equal(unknown.status, 500);
  assert.equal(unknown.code, "INTERNAL_SERVER_ERROR");
  assert.doesNotMatch(unknown.message, /MongoServerError|private database/);
});

test("uses actionable body-size and rate-limit responses", () => {
  assert.equal(normalizeError({ status: 413, type: "entity.too.large" }).code, "REQUEST_BODY_TOO_LARGE");
  assert.equal(normalizeError({ status: 429 }).code, "RATE_LIMITED");
});
