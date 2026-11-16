import assert from "node:assert/strict";
import test from "node:test";
import { StaffRole, UserRole } from "../models/User.js";
import { hasStaffCapability, isBusinessOwner, type StaffCapability } from "./staff-permissions.js";

test("staff permissions are limited to team management and leave workflows", () => {
  assert.equal(hasStaffCapability(UserRole.STAFF, StaffRole.STAFF, "leave:request"), true);
  assert.equal(hasStaffCapability(UserRole.STAFF, StaffRole.STAFF, "team:manage"), false);
  assert.equal(hasStaffCapability(UserRole.STAFF, StaffRole.ADMIN, "team:manage"), true);
  assert.equal(hasStaffCapability(UserRole.STAFF, StaffRole.ADMIN, "leave:review"), true);
});

test("only business owners receive capabilities outside the explicit staff set", () => {
  assert.equal(hasStaffCapability(UserRole.STAFF, StaffRole.ADMIN, "finance:manage" as StaffCapability), false);
  assert.equal(hasStaffCapability(UserRole.STAFF, StaffRole.ADMIN, "settings:manage" as StaffCapability), false);
  assert.equal(hasStaffCapability(UserRole.STAFF, StaffRole.ADMIN, "business:admin" as StaffCapability), false);
  assert.equal(isBusinessOwner(UserRole.STAFF), false);
  assert.equal(isBusinessOwner(UserRole.BUSINESS_ADMIN), true);
});
