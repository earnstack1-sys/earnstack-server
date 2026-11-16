import { StaffRole, UserRole } from "../models/User.js";

export type StaffCapability = "team:manage" | "leave:request" | "leave:review";

export function hasStaffCapability(
  userRole: string,
  staffRole: string | undefined,
  capability: StaffCapability,
): boolean {
  if (userRole === UserRole.BUSINESS_ADMIN) return true;
  if (userRole !== UserRole.STAFF) return false;
  if (capability === "leave:request") return true;
  return staffRole === StaffRole.ADMIN &&
    (capability === "team:manage" || capability === "leave:review");
}

export function isBusinessOwner(userRole: string): boolean {
  return userRole === UserRole.BUSINESS_ADMIN;
}
