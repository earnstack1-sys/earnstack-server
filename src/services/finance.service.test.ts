import assert from "node:assert/strict";
import test from "node:test";
import { validateJournalBalance } from "./finance.service.js";

test("accepts a balanced double-entry journal", () => {
  assert.deepEqual(validateJournalBalance([{ debit: 125.5, credit: 0 }, { debit: 0, credit: 125.5 }]), { debit: 125.5, credit: 125.5 });
});

test("rejects an unbalanced journal", () => {
  assert.throws(() => validateJournalBalance([{ debit: 100, credit: 0 }, { debit: 0, credit: 99 }]), /Journal debits must equal credits/);
});

test("rejects a line that has both debit and credit or neither", () => {
  assert.throws(() => validateJournalBalance([{ debit: 10, credit: 10 }, { debit: 0, credit: 0 }]), /Journal debits must equal credits|Each journal line/);
});

test("rounds journal totals to currency precision before comparing", () => {
  assert.deepEqual(validateJournalBalance([{ debit: 1.005, credit: 0 }, { debit: 0, credit: 1.01 }]), { debit: 1.01, credit: 1.01 });
});
