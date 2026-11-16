import assert from "node:assert/strict";
import test from "node:test";
import { canAdmin } from "./admin.permissions.js";

test("Support Admin is read-only and cannot manage promotions or businesses", () => {
  const support = { role: "SUPPORT_ADMIN" as const, permissions: [] };
  assert.equal(canAdmin(support, "businesses.view"), true);
  assert.equal(canAdmin(support, "payments.view"), true);
  assert.equal(canAdmin(support, "businesses.manage"), false);
  assert.equal(canAdmin(support, "promotions.activate"), false);
  assert.equal(canAdmin(support, "administrators.manage"), false);
});

test("only Super Admin receives the full platform permission catalog", () => {
  assert.equal(canAdmin({ role: "ADMIN", permissions: [] }, "administrators.manage"), false);
  assert.equal(canAdmin({ role: "SUPER_ADMIN", permissions: [] }, "administrators.manage"), true);
  assert.equal(canAdmin({ role: "SUPER_ADMIN", permissions: [] }, "promotions.delete"), true);
});

test("data model editing is available to Admin but permanent deletion is Super Admin only", () => {
  assert.equal(canAdmin({ role: "ADMIN", permissions: [] }, "records.view"), true);
  assert.equal(canAdmin({ role: "ADMIN", permissions: [] }, "records.edit"), true);
  assert.equal(canAdmin({ role: "ADMIN", permissions: [] }, "records.delete"), false);
  assert.equal(canAdmin({ role: "SUPPORT_ADMIN", permissions: [] }, "records.view"), false);
  assert.equal(canAdmin({ role: "SUPER_ADMIN", permissions: [] }, "records.delete"), true);
});
