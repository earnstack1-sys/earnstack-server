import type { ErrorRequestHandler } from "express";
import mongoose from "mongoose";
import { ZodError, type ZodIssue } from "zod";
import { logger } from "../config/logger.js";
import { ApiError } from "../utils/ApiError.js";

type PublicError = {
  status: number;
  code: string;
  message: string;
  field?: string;
  errors?: Record<string, string>;
};

const labels: Record<string, string> = {
  name: "name", email: "email address", phone: "phone number", password: "password",
  amount: "amount", quantity: "quantity", sku: "SKU", barcode: "barcode",
  customerId: "customer", productId: "product", invoiceNumber: "invoice number",
  dueDate: "due date", businessId: "business", categoryId: "category",
};

function fieldLabel(path: string): string {
  const last = path.split(".").filter(Boolean).at(-1) ?? "value";
  return labels[last] ?? last.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
}

function readableValidation(issue: ZodIssue): string {
  const path = issue.path.map(String).join(".");
  const label = fieldLabel(path);
  if (path.endsWith("email") && issue.code === "invalid_format") return "Please enter a valid email address.";
  if (issue.code === "too_small") {
    const minimum = "minimum" in issue ? issue.minimum : undefined;
    if (minimum === 1) return `Please enter the ${label}.`;
    if (typeof minimum === "number") return `The ${label} must be at least ${minimum}.`;
  }
  if (issue.code === "invalid_type") return `Please provide a valid ${label}.`;
  if (issue.code === "invalid_format") return `Please enter a valid ${label}.`;
  const message = issue.message;
  if (/too small: expected|too big: expected|invalid input/i.test(message)) return `Please check the ${label}.`;
  return message;
}

function zodFields(error: ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = issue.path.map(String).join(".");
    if (field && !fields[field]) fields[field] = readableValidation(issue);
  }
  return fields;
}

export function normalizeError(error: unknown): PublicError {
  if (error instanceof ApiError) {
    return {
      status: error.statusCode,
      code: error.code ?? "REQUEST_ERROR",
      message: error.message,
      ...(error.options.field ? { field: error.options.field } : {}),
      ...(error.options.errors ? { errors: error.options.errors } : {}),
    };
  }

  if (error instanceof ZodError) {
    const errors = zodFields(error);
    return { status: 400, code: "VALIDATION_ERROR", message: "Please correct the highlighted fields.", errors };
  }

  if (error instanceof mongoose.Error.ValidationError) {
    const errors = Object.fromEntries(Object.entries(error.errors).map(([field, issue]) => [field, `${fieldLabel(field)} is not valid.`]));
    return { status: 400, code: "VALIDATION_ERROR", message: "Please correct the highlighted fields.", errors };
  }

  const dbError = error as { code?: number; keyPattern?: Record<string, unknown>; keyValue?: Record<string, unknown>; status?: number; type?: string };
  if (dbError?.code === 11000) {
    const duplicateFields = Object.keys(dbError.keyPattern ?? dbError.keyValue ?? {});
    const field = duplicateFields.find((key) => ["email", "phone", "sku", "barcode", "invoiceNumber", "reference", "identifierKeys"].includes(key)) ?? duplicateFields.at(-1);
    const identifier = String(dbError.keyValue?.identifierKeys ?? "");
    if (duplicateFields.includes("identifierKeys") && identifier.startsWith("sku:")) return { status: 409, code: "PRODUCT_SKU_ALREADY_EXISTS", message: "This SKU is already assigned to another product in your business.", field: "sku" };
    if (duplicateFields.includes("identifierKeys") && identifier.startsWith("barcode:")) return { status: 409, code: "PRODUCT_BARCODE_ALREADY_EXISTS", message: "This barcode already belongs to another product or product variant in your business.", field: "barcode" };
    const messages: Record<string, string> = {
      email: "This email address is already in use. Check the existing record or use a different email.",
      phone: "This phone number is already in use. Check the existing record or use a different number.",
      sku: "This SKU is already assigned to another product.",
      barcode: "This barcode already belongs to another product or product variant.",
      invoiceNumber: "This invoice number is already in use. Please use a different number.",
      reference: "This transaction reference has already been used.",
    };
    const code = field === "invoiceNumber" ? "INVOICE_NUMBER_ALREADY_EXISTS" : field === "sku" ? "PRODUCT_SKU_ALREADY_EXISTS" : field === "barcode" ? "PRODUCT_BARCODE_ALREADY_EXISTS" : "RESOURCE_CONFLICT";
    return { status: 409, code, message: field && messages[field] ? messages[field]! : "A record with these details already exists. Check the existing record and try again.", ...(field ? { field } : {}) };
  }

  if (error instanceof mongoose.Error.CastError) {
    return { status: 400, code: "INVALID_IDENTIFIER", message: "That record identifier is not valid. Refresh the page and try again.", field: error.path };
  }

  const parserStatus = typeof dbError?.status === "number" ? dbError.status : undefined;
  const parserType = typeof dbError?.type === "string" ? dbError.type : "";
  if (parserStatus === 413 || parserType === "entity.too.large") return { status: 413, code: "REQUEST_BODY_TOO_LARGE", message: "This file or request is too large. Reduce its size and try again." };
  if (parserStatus === 400 || parserType === "entity.parse.failed") return { status: 400, code: "INVALID_REQUEST_BODY", message: "We couldn't read the submitted information. Check the form and try again." };
  if (parserStatus === 429) return { status: 429, code: "RATE_LIMITED", message: "Too many requests were made. Wait a moment, then try again." };
  if (parserStatus === 401) return { status: 401, code: "AUTHENTICATION_REQUIRED", message: "Your session has expired. Sign in again to continue." };
  if (parserStatus === 403) return { status: 403, code: "PERMISSION_DENIED", message: "You don't have permission to perform this action. Contact your business administrator if you need access." };
  if (parserStatus === 404) return { status: 404, code: "RESOURCE_NOT_FOUND", message: "We couldn't find that record. It may have been removed or may no longer be available to this business." };
  if (parserStatus === 409) return { status: 409, code: "RESOURCE_CONFLICT", message: "This record has changed or conflicts with another record. Refresh and check the latest information." };
  if (parserStatus && parserStatus >= 400 && parserStatus < 500) return { status: parserStatus, code: "REQUEST_ERROR", message: "We couldn't process that information. Review it and try again." };
  return { status: 500, code: "INTERNAL_SERVER_ERROR", message: "EarnStack couldn't complete this action. The result could not be confirmed. Check the relevant record before retrying, or contact support if the issue continues." };
}

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  const normalized = normalizeError(error);
  if (normalized.status >= 500) {
    logger.error({ err: error, requestId: req.requestId, method: req.method, path: req.path }, "Request failed");
  } else if (!(error instanceof ApiError)) {
    logger.warn({ err: error, requestId: req.requestId, method: req.method, path: req.path, code: normalized.code }, "Request rejected");
  }
  const response = {
    success: false,
    code: normalized.code,
    message: normalized.message,
    ...(normalized.field ? { field: normalized.field } : {}),
    ...(normalized.errors ? { errors: normalized.errors } : {}),
    requestId: req.requestId,
    // Retain the nested shape used by existing web and mobile API clients.
    error: {
      code: normalized.code,
      message: normalized.message,
      ...(normalized.field ? { field: normalized.field } : {}),
      ...(normalized.errors ? { errors: normalized.errors } : {}),
      requestId: req.requestId,
    },
  };
  res.status(normalized.status).json(response);
};
