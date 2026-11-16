import type { AdminRole, PlatformAdministratorRecord } from "./admin.models.js";

export const ADMIN_PERMISSIONS = [
  "dashboard.view",
  "records.view",
  "records.edit",
  "records.delete",
  "businesses.view",
  "businesses.manage",
  "users.view",
  "users.manage",
  "subscriptions.view",
  "subscriptions.manage",
  "promotions.view",
  "promotions.create",
  "promotions.edit",
  "promotions.activate",
  "promotions.deactivate",
  "promotions.delete",
  "payments.view",
  "modules.view",
  "modules.manage",
  "analytics.view",
  "administrators.manage",
  "audit_logs.view",
  "settings.view",
] as const;

export type AdminPermission = typeof ADMIN_PERMISSIONS[number];

const DEFAULT_ROLE_PERMISSIONS: Record<Exclude<AdminRole, "SUPER_ADMIN">, AdminPermission[]> = {
  ADMIN: [
    "dashboard.view",
    "records.view",
    "records.edit",
    "businesses.view",
    "businesses.manage",
    "users.view",
    "users.manage",
    "subscriptions.view",
    "subscriptions.manage",
    "promotions.view",
    "promotions.create",
    "promotions.edit",
    "promotions.activate",
    "promotions.deactivate",
    "payments.view",
    "modules.view",
    "modules.manage",
    "analytics.view",
    "audit_logs.view",
    "settings.view",
  ],
  SUPPORT_ADMIN: [
    "dashboard.view",
    "businesses.view",
    "users.view",
    "subscriptions.view",
    "promotions.view",
    "payments.view",
    "modules.view",
  ],
};

export function permissionsForAdmin(admin: Pick<PlatformAdministratorRecord, "role" | "permissions">): Set<string> {
  return new Set(admin.role === "SUPER_ADMIN"
    ? ADMIN_PERMISSIONS
    : [...DEFAULT_ROLE_PERMISSIONS[admin.role], ...admin.permissions]);
}

export function canAdmin(admin: Pick<PlatformAdministratorRecord, "role" | "permissions">, permission: AdminPermission): boolean {
  return permissionsForAdmin(admin).has(permission);
}
