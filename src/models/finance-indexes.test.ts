import assert from "node:assert/strict";
import test from "node:test";
import { ChartOfAccount } from "./ChartOfAccount.js";
import { Expense } from "./Expense.js";
import { ExpensePayment } from "./ExpensePayment.js";
import { FinancialAccount } from "./FinancialAccount.js";
import { FinancialAttachment } from "./FinancialAttachment.js";
import { IncomeRecord } from "./IncomeRecord.js";
import { JournalEntry } from "./JournalEntry.js";

test("business chart of accounts prevent duplicate codes",()=>{
  assert.ok(ChartOfAccount.schema.indexes().some(([keys,options])=>options.unique&&keys.businessId===1&&keys.code===1));
});
test("expense and income creation requests are idempotent within a business",()=>{
  assert.ok(Expense.schema.indexes().some(([keys,options])=>options.unique&&keys.businessId===1&&keys.idempotencyHash===1));
  assert.ok(IncomeRecord.schema.indexes().some(([keys,options])=>options.unique&&keys.businessId===1&&keys.idempotencyHash===1));
  assert.ok(ExpensePayment.schema.indexes().some(([keys,options])=>options.unique&&keys.businessId===1&&keys.idempotencyHash===1));
});
test("posted journals cannot duplicate a source financial event",()=>{
  assert.ok(JournalEntry.schema.indexes().some(([keys,options])=>options.unique&&keys.businessId===1&&keys.sourceModule===1&&keys.sourceRecord===1&&options.partialFilterExpression?.status==="posted"));
});
test("financial accounts, attachments and expense references are business scoped",()=>{
  assert.ok(FinancialAccount.schema.indexes().some(([keys,options])=>options.unique&&keys.businessId===1&&keys.name===1));
  assert.ok(FinancialAttachment.schema.indexes().some(([keys,options])=>options.unique&&keys.businessId===1&&keys.expenseId===1&&keys.sha256===1));
  assert.ok(Expense.schema.indexes().some(([keys,options])=>options.unique&&keys.businessId===1&&keys.reference===1));
});
