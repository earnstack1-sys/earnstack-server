import assert from "node:assert/strict";
import test from "node:test";
import { LeaveRequest } from "./LeaveRequest.js";
import { StaffActivityLog } from "./StaffActivityLog.js";

test("staff activity history is indexed by business and time", () => {
  assert.ok(
    StaffActivityLog.schema
      .indexes()
      .some(([keys]) => keys.businessId === 1 && keys.createdAt === -1),
  );
});

test("leave requests are indexed for business-level manager review", () => {
  assert.ok(
    LeaveRequest.schema
      .indexes()
      .some(([keys]) => keys.businessId === 1 && keys.status === 1 && keys.startDate === 1),
  );
});
