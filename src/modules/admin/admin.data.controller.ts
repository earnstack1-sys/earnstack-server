import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import "../../models/ApiIntegration.js";
import "../../models/ApiKey.js";
import "../../models/ApiRateLimitCounter.js";
import "../../models/ApiRequestLog.js";
import "../../models/AuthSession.js";
import "../../models/Business.js";
import "../../models/BusinessIntelligenceAuditLog.js";
import "../../models/BusinessIntelligenceConversation.js";
import "../../models/BusinessIntelligenceMessage.js";
import "../../models/BusinessIntelligencePermission.js";
import "../../models/BusinessMarketingIntegration.js";
import "../../models/BusinessPlanSubscription.js";
import "../../models/BusinessSubscription.js";
import "../../models/Campaign.js";
import "../../models/CampaignLog.js";
import "../../models/CampaignRecipient.js";
import "../../models/ChartOfAccount.js";
import "../../models/Expense.js";
import "../../models/ExpensePayment.js";
import "../../models/FinancialAccount.js";
import "../../models/FinancialAttachment.js";
import "../../models/FinancialCategory.js";
import "../../models/FinancialSettings.js";
import "../../models/IncomeRecord.js";
import "../../models/InventoryBalance.js";
import "../../models/InventoryMovement.js";
import "../../models/InventorySettings.js";
import "../../models/Invoice.js";
import "../../models/InvoiceAudit.js";
import "../../models/InvoicePayment.js";
import "../../models/InvoiceSequence.js";
import "../../models/InvoiceTemplate.js";
import "../../models/JournalEntry.js";
import "../../models/LeaveRequest.js";
import "../../models/Payment.js";
import "../../models/PaymentAuditLog.js";
import "../../models/PaymentTransaction.js";
import "../../models/PlatformEarning.js";
import "../../models/Product.js";
import "../../models/ProductCategory.js";
import "../../models/StaffActivityLog.js";
import "../../models/Store.js";
import "../../models/StoreDiscount.js";
import "../../models/StoreDiscountRedemption.js";
import "../../models/StoreOrder.js";
import "../../models/SubscriptionAuditLog.js";
import "../../models/SubscriptionMigrationAudit.js";
import "../../models/SubscriptionPayment.js";
import "../../models/SubscriptionPlan.js";
import "../../models/SubscriptionPromotion.js";
import "../../models/SubscriptionPromotionRedemption.js";
import "../../models/User.js";
import "../../models/Wallet.js";
import "../../models/WalletTransaction.js";
import "../../models/Warehouse.js";
import { DEVELOPER_API_SCOPES } from "../../config/developer-api-scopes.js";
import { writeAdminAudit } from "./admin.audit.js";
import { ApiError } from "../../utils/ApiError.js";

type AdminDataModel = mongoose.Model<Record<string, unknown>>;
type AdminDataField = {
  key: string;
  type: string;
  label: string;
  required: boolean;
  editable: boolean;
  options: string[];
  referenceModel?: string;
};

const MODEL_NAMES = [
  "ApiIntegration", "ApiKey", "ApiRateLimitCounter", "ApiRequestLog", "AuthSession", "Business",
  "BusinessIntelligenceAuditLog", "BusinessIntelligenceConversation", "BusinessIntelligenceMessage",
  "BusinessIntelligencePermission", "BusinessMarketingIntegration", "BusinessPlanSubscription",
  "BusinessSubscription", "Campaign", "CampaignLog", "CampaignRecipient", "ChartOfAccount",
  "Expense", "ExpensePayment", "FinancialAccount", "FinancialAttachment", "FinancialCategory",
  "FinancialSettings", "IncomeRecord", "InventoryBalance", "InventoryMovement", "InventorySettings",
  "Invoice", "InvoiceAudit", "InvoicePayment", "InvoiceSequence", "InvoiceTemplate", "JournalEntry",
  "LeaveRequest", "Payment", "PaymentAuditLog", "PaymentTransaction", "PlatformEarning", "Product",
  "ProductCategory", "StaffActivityLog", "Store", "StoreDiscount", "StoreDiscountRedemption",
  "StoreOrder", "SubscriptionAuditLog", "SubscriptionMigrationAudit", "SubscriptionMigrationRun",
  "SubscriptionPayment", "SubscriptionPlan", "SubscriptionPromotion",
  "SubscriptionPromotionRedemption", "User", "Wallet", "WalletTransaction", "Warehouse",
  "PlatformAdminAudit", "PlatformAdministrator", "PlatformAdminSession",
] as const;

const AUTHENTICATION_MODELS = new Set(["AuthSession", "PlatformAdministrator", "PlatformAdminSession"]);
const SENSITIVE_PATH = /password|secret|token|credential|authorization|hash|pin|otp|private|signature|api.?key|client.?key|refresh|reset|verification|rawbody|request.?body|response.?body|headers|cookies|payload|^data$/i;
const READ_ONLY_MODELS = new Set([
  "ApiKey",
  "ApiRateLimitCounter",
  "ApiRequestLog",
  "BusinessIntelligenceAuditLog",
  "BusinessIntelligencePermission",
  "BusinessPlanSubscription",
  "CampaignLog",
  "CampaignRecipient",
  "ExpensePayment",
  "FinancialAttachment",
  "InvoiceAudit",
  "InvoicePayment",
  "JournalEntry",
  "Payment",
  "PaymentAuditLog",
  "PaymentTransaction",
  "PlatformAdminAudit",
  "PlatformEarning",
  "StaffActivityLog",
  "StoreDiscountRedemption",
  "SubscriptionAuditLog",
  "SubscriptionMigrationAudit",
  "SubscriptionMigrationRun",
  "SubscriptionPayment",
  "SubscriptionPromotionRedemption",
  "Wallet",
  "WalletTransaction",
]);
const PROTECTED_FIELDS: Record<string, Set<string>> = {
  Business: new Set(["adminSuspendedAt", "adminSuspensionReason", "activeModules", "isActive", "platformBlocked", "status", "subscriptionPlan"]),
  User: new Set(["isVerified", "role", "staffRole", "status"]),
};
const FIELD_LABELS: Record<string, string> = {
  businessId: "Business",
  createdBy: "Created by",
  grantedBy: "Granted by",
  integrationId: "Integration",
  ownerId: "Business owner",
  revokedBy: "Revoked by",
  rotatedFrom: "Rotated from",
  userId: "User",
  scopes: "Access scopes",
};
const SCOPE_LABELS = new Map<string, string>(DEVELOPER_API_SCOPES.map(({ scope, label }) => [scope, label]));
const REFERENCE_LABEL_FIELDS: Record<string, string[]> = {
  ApiIntegration: ["name", "integrationType"],
  Business: ["name", "email"],
  BusinessPlanSubscription: ["plan", "status"],
  Campaign: ["name", "status"],
  Expense: ["reference", "title"],
  FinancialAccount: ["name", "accountType"],
  FinancialCategory: ["name"],
  Invoice: ["invoiceNumber", "title"],
  Product: ["name", "sku"],
  Store: ["name", "slug"],
  StoreOrder: ["orderNumber", "status"],
  SubscriptionPayment: ["reference", "status"],
  SubscriptionPlan: ["name"],
  SubscriptionPromotion: ["name", "code"],
  User: ["name", "email"],
  Warehouse: ["name"],
};

export function adminDataFieldLabel(key: string): string {
  return FIELD_LABELS[key] ?? key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/^./, (letter) => letter.toUpperCase());
}

export function formatAdminDisplayValue(
  key: string,
  value: unknown,
  referenceModel?: string,
  labels?: ReadonlyMap<string, string>,
): unknown {
  if (key === "scopes" && Array.isArray(value)) {
    return value.map((scope) => typeof scope === "string" ? SCOPE_LABELS.get(scope) ?? scope : scope);
  }
  if (!referenceModel) return value;
  const formatReference = (item: unknown) => {
    const id = objectIdString(item);
    if (!id) return item;
    return labels?.get(id) ?? `${referenceModel.replace(/([a-z])([A-Z])/g, "$1 $2")} not found (${id})`;
  };
  return Array.isArray(value) ? value.map(formatReference) : formatReference(value);
}

function getModel(name: string): AdminDataModel {
  if (!MODEL_NAMES.includes(name as typeof MODEL_NAMES[number])) {
    throw new ApiError(404, "Data model not found", "ADMIN_MODEL_NOT_FOUND");
  }
  const model = mongoose.models[name];
  if (!model) throw new ApiError(500, `Data model ${name} is not registered`, "ADMIN_MODEL_NOT_REGISTERED");
  return model as AdminDataModel;
}

function isSensitivePath(path: string): boolean {
  return path.split(".").some((part) => SENSITIVE_PATH.test(part));
}

function getFields(name: string, model: AdminDataModel): AdminDataField[] {
  const immutable = READ_ONLY_MODELS.has(name);
  const protectedFields = PROTECTED_FIELDS[name] ?? new Set<string>();
  return Object.entries(model.schema.paths)
    .filter(([key]) => !key.includes(".") && key !== "__v" && !isSensitivePath(key))
    .map(([key, schemaPath]) => {
      const path = schemaPath as mongoose.SchemaType & {
        caster?: mongoose.SchemaType;
        enumValues?: unknown[];
        options: mongoose.SchemaTypeOptions<unknown>;
      };
      const directRef = path.options.ref;
      const arrayRef = path.caster?.options.ref;
      const referenceModel = typeof directRef === "string"
        ? directRef
        : typeof arrayRef === "string" ? arrayRef : undefined;
      const primitive = ["String", "Number", "Boolean", "Date"].includes(path.instance);
      return {
        key,
        type: path.instance,
        label: adminDataFieldLabel(key),
        required: path.isRequired ?? false,
        editable: !immutable
          && primitive
          && key !== "_id"
          && key !== "createdAt"
          && key !== "updatedAt"
          && !path.options.immutable
          && !protectedFields.has(key),
        options: Array.isArray(path.enumValues)
          ? path.enumValues.filter((option): option is string => typeof option === "string")
          : [],
        ...(referenceModel ? { referenceModel } : {}),
      };
    });
}

function sanitize(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (value instanceof mongoose.Types.ObjectId) return value.toString();
  if (Buffer.isBuffer(value)) return "[binary data hidden]";
  if (Array.isArray(value)) return value.map(sanitize);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !isSensitivePath(key))
        .map(([key, entry]) => [key, sanitize(entry)]),
    );
  }
  return value;
}

export function sanitizeAdminRecord(value: unknown): Record<string, unknown> {
  const sanitized = sanitize(value);
  return typeof sanitized === "object" && sanitized !== null && !Array.isArray(sanitized)
    ? sanitized as Record<string, unknown>
    : {};
}

function objectIdString(value: unknown): string | undefined {
  if (value instanceof mongoose.Types.ObjectId) return value.toString();
  if (typeof value === "string" && mongoose.isValidObjectId(value)) return value;
  return undefined;
}

function referenceDisplayLabel(modelName: string, record: Record<string, unknown>, id: string): string {
  const labels = REFERENCE_LABEL_FIELDS[modelName] ?? ["name", "email", "title", "code", "reference"];
  const parts = labels
    .map((key) => record[key])
    .filter((value): value is string | number => typeof value === "string" || typeof value === "number")
    .map(String)
    .filter(Boolean);
  if (parts.length) return parts.join(" · ");
  return `${modelName.replace(/([a-z])([A-Z])/g, "$1 $2")} not found (${id})`;
}

async function buildDisplayRecords(
  fields: AdminDataField[],
  records: Record<string, unknown>[],
): Promise<Record<string, unknown>[]> {
  const refs = new Map<string, Set<string>>();
  for (const field of fields) {
    if (!field.referenceModel) continue;
    const ids = new Set<string>();
    for (const record of records) {
      const values = Array.isArray(record[field.key]) ? record[field.key] as unknown[] : [record[field.key]];
      for (const value of values) {
        const id = objectIdString(value);
        if (id) ids.add(id);
      }
    }
    if (ids.size) refs.set(field.referenceModel, ids);
  }

  const referenceLabels = new Map<string, Map<string, string>>();
  await Promise.all([...refs].map(async ([modelName, ids]) => {
    if (!MODEL_NAMES.includes(modelName as typeof MODEL_NAMES[number])) return;
    const referencedModel = getModel(modelName);
    const configuredFields = REFERENCE_LABEL_FIELDS[modelName] ?? ["name", "email", "title", "code", "reference"];
    const selectedFields = configuredFields
      .filter((key) => key in referencedModel.schema.paths && !isSensitivePath(key))
      .join(" ");
    const referencedRecords = await referencedModel.find({ _id: { $in: [...ids] } })
      .select(selectedFields || "_id")
      .lean();
    const labels = new Map<string, string>();
    for (const record of referencedRecords) {
      const safe = sanitizeAdminRecord(record);
      const id = objectIdString(record._id);
      if (id) labels.set(id, referenceDisplayLabel(modelName, safe, id));
    }
    referenceLabels.set(modelName, labels);
  }));

  return records.map((record) => {
    const displayRecord = { ...record };
    for (const field of fields) {
      displayRecord[field.key] = formatAdminDisplayValue(
        field.key,
        record[field.key],
        field.referenceModel,
        field.referenceModel ? referenceLabels.get(field.referenceModel) : undefined,
      );
    }
    return sanitizeAdminRecord(displayRecord);
  });
}

function pagination(query: Record<string, unknown>) {
  const parsed = z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    q: z.string().trim().max(120).optional(),
  }).safeParse(query);
  if (!parsed.success) throw new ApiError(400, "Invalid page, page size, or search term", "INVALID_ADMIN_QUERY");
  return parsed.data;
}

function requiredRouteParam(value: string | string[] | undefined, name: string): string {
  if (typeof value !== "string" || !value) throw new ApiError(400, `Invalid ${name}`);
  return value;
}

function businessIdOf(record: Record<string, unknown>): string | undefined {
  const value = record.businessId;
  return value instanceof mongoose.Types.ObjectId ? value.toString() : undefined;
}

async function ensureUnreferenced(modelName: string, recordId: string): Promise<void> {
  for (const candidateName of MODEL_NAMES) {
    const candidate = getModel(candidateName);
    for (const [pathName, schemaPath] of Object.entries(candidate.schema.paths)) {
      const pathOptions = schemaPath.options as mongoose.SchemaTypeOptions<unknown>;
      if (pathOptions.ref !== modelName) continue;
      if (await candidate.exists({ [pathName]: recordId })) {
        throw new ApiError(
          409,
          `This record is still referenced by ${candidateName} and cannot be deleted.`,
          "ADMIN_RECORD_IN_USE",
        );
      }
    }
  }
}

export const listAdminDataModels: RequestHandler = async (req, res) => {
  const models = await Promise.all(MODEL_NAMES.map(async (name) => {
    const model = getModel(name);
    const restricted = AUTHENTICATION_MODELS.has(name);
    const fields = getFields(name, model);
    return {
      name,
      collection: model.collection.collectionName,
      count: restricted ? null : await model.estimatedDocumentCount(),
      editable: !restricted && fields.some((field) => field.editable),
      deletable: !restricted && !READ_ONLY_MODELS.has(name),
      restricted,
      canEdit: req.platformAdmin?.permissions.includes("records.edit") ?? false,
      canDelete: req.platformAdmin?.role === "SUPER_ADMIN",
    };
  }));
  res.json({ models });
};

export const listAdminModelRecords: RequestHandler = async (req, res) => {
  const modelName = requiredRouteParam(req.params.modelName, "model name");
  if (AUTHENTICATION_MODELS.has(modelName)) {
    throw new ApiError(403, "Authentication and administrator account records are not available in the data browser", "ADMIN_AUTH_DATA_HIDDEN");
  }
  const model = getModel(modelName);
  const fields = getFields(modelName, model);
  const { page, limit, q } = pagination(req.query as Record<string, unknown>);
  const searchableFields = fields
    .filter((field) => field.type === "String" && field.key !== "_id")
    .map((field) => field.key);
  const filter: Record<string, unknown> = {};
  if (q && searchableFields.length) {
    const pattern = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    filter.$or = searchableFields.map((key) => ({ [key]: pattern }));
  }
  const selectedFields = fields.map((field) => field.key).join(" ") || "_id";
  const [records, total] = await Promise.all([
    model.find(filter)
      .select(selectedFields)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    model.countDocuments(filter),
  ]);
  const safeRecords = records.map(sanitizeAdminRecord);
  res.json({
    model: {
      name: modelName,
      collection: model.collection.collectionName,
      editable: fields.some((field) => field.editable),
      deletable: !READ_ONLY_MODELS.has(modelName),
      restricted: false,
      canEdit: req.platformAdmin?.permissions.includes("records.edit") ?? false,
      canDelete: req.platformAdmin?.role === "SUPER_ADMIN",
    },
    fields,
    records: safeRecords,
    displayRecords: await buildDisplayRecords(fields, records),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
};

const editRecordSchema = z.object({
  fields: z.record(z.string(), z.unknown()).refine((fields) => Object.keys(fields).length > 0, "Provide at least one editable field"),
  reason: z.string().trim().min(3).max(1000),
});

export const updateAdminModelRecord: RequestHandler = async (req, res) => {
  const modelName = requiredRouteParam(req.params.modelName, "model name");
  const recordId = requiredRouteParam(req.params.recordId, "record ID");
  const model = getModel(modelName);
  if (READ_ONLY_MODELS.has(modelName)) {
    throw new ApiError(403, "This model is read-only to protect financial, security, and audit history", "ADMIN_MODEL_READ_ONLY");
  }
  if (!mongoose.isValidObjectId(recordId)) throw new ApiError(400, "Invalid record ID");
  const parsed = editRecordSchema.safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid record update");
  const editableFields = new Set(getFields(modelName, model).filter((field) => field.editable).map((field) => field.key));
  const invalidFields = Object.keys(parsed.data.fields).filter((key) => !editableFields.has(key));
  if (invalidFields.length) throw new ApiError(400, `These fields cannot be edited: ${invalidFields.join(", ")}`, "ADMIN_FIELD_NOT_EDITABLE");
  const record = await model.findById(recordId);
  if (!record) throw new ApiError(404, "Record not found");
  const previousValue = sanitizeAdminRecord(record.toObject());
  const changes = sanitizeAdminRecord(parsed.data.fields);
  await writeAdminAudit(req, {
    action: "data_record.update_requested",
    resourceType: modelName,
    resourceId: recordId,
    businessId: businessIdOf(previousValue),
    previousValue,
    newValue: changes,
    reason: parsed.data.reason,
  });
  for (const [key, value] of Object.entries(parsed.data.fields)) record.set(key, value);
  await record.save();
  const updatedValue = sanitizeAdminRecord(record.toObject());
  await writeAdminAudit(req, {
    action: "data_record.updated",
    resourceType: modelName,
    resourceId: recordId,
    businessId: businessIdOf(updatedValue),
    previousValue,
    newValue: updatedValue,
    reason: parsed.data.reason,
  });
  res.json({ record: updatedValue });
};

const deleteRecordSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
});

export const deleteAdminModelRecord: RequestHandler = async (req, res) => {
  if (req.platformAdmin?.role !== "SUPER_ADMIN") {
    throw new ApiError(403, "Only a Super Admin can permanently delete records", "SUPER_ADMIN_REQUIRED");
  }
  const modelName = requiredRouteParam(req.params.modelName, "model name");
  const recordId = requiredRouteParam(req.params.recordId, "record ID");
  const model = getModel(modelName);
  if (READ_ONLY_MODELS.has(modelName)) {
    throw new ApiError(403, "This model is read-only to protect financial, security, and audit history", "ADMIN_MODEL_READ_ONLY");
  }
  if (!mongoose.isValidObjectId(recordId)) throw new ApiError(400, "Invalid record ID");
  const parsed = deleteRecordSchema.safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "A deletion reason is required");
  const record = await model.findById(recordId);
  if (!record) throw new ApiError(404, "Record not found");
  const previousValue = sanitizeAdminRecord(record.toObject());
  const businessId = businessIdOf(previousValue);
  await ensureUnreferenced(modelName, recordId);
  await writeAdminAudit(req, {
    action: "data_record.delete_requested",
    resourceType: modelName,
    resourceId: recordId,
    businessId,
    previousValue,
    reason: parsed.data.reason,
  });
  const result = await model.deleteOne({ _id: record._id });
  if (result.deletedCount !== 1) throw new ApiError(409, "Record changed before it could be deleted", "ADMIN_DELETE_CONFLICT");
  await writeAdminAudit(req, {
    action: "data_record.deleted",
    resourceType: modelName,
    resourceId: recordId,
    businessId,
    previousValue,
    reason: parsed.data.reason,
  });
  res.status(204).end();
};
