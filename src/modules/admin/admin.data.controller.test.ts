import assert from "node:assert/strict";
import test from "node:test";
import {
  adminDataFieldLabel,
  formatAdminDisplayValue,
  sanitizeAdminRecord,
} from "./admin.data.controller.js";

test("admin data views redact credentials and binary file contents recursively", () => {
  const result = sanitizeAdminRecord({
    name: "Example",
    passwordHash: "hidden",
    nested: {
      apiSecret: "hidden",
      refreshToken: "hidden",
      visibleStatus: "active",
    },
    headers: { authorization: "hidden" },
    file: Buffer.from("private"),
  });

  assert.deepEqual(result, {
    name: "Example",
    nested: { visibleStatus: "active" },
    file: "[binary data hidden]",
  });
});

test("admin data tables show business/user names and readable API scopes", () => {
  const businessId = "6af0d6f88ffd1c07126f3669";
  const userId = "69fe3bc98ca9a01d53778f39";
  const labels = new Map([
    [businessId, "EarnStack Business"],
    [userId, "Damian Stanley · stanley@example.com"],
  ]);

  assert.equal(adminDataFieldLabel("businessId"), "Business");
  assert.equal(adminDataFieldLabel("createdBy"), "Created by");
  assert.equal(formatAdminDisplayValue("businessId", businessId, "Business", labels), "EarnStack Business");
  assert.equal(formatAdminDisplayValue("createdBy", userId, "User", labels), "Damian Stanley · stanley@example.com");
  assert.deepEqual(
    formatAdminDisplayValue("scopes", ["business:read", "products:read", "customers:read"]),
    ["Read business profile", "Read products", "Read customers"],
  );
});
