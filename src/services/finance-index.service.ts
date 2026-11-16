import { ChartOfAccount } from "../models/ChartOfAccount.js";
import { Expense } from "../models/Expense.js";
import { ExpensePayment } from "../models/ExpensePayment.js";
import { FinancialAccount } from "../models/FinancialAccount.js";
import { FinancialAttachment } from "../models/FinancialAttachment.js";
import { FinancialCategory } from "../models/FinancialCategory.js";
import { FinancialSettings } from "../models/FinancialSettings.js";
import { IncomeRecord } from "../models/IncomeRecord.js";
import { JournalEntry } from "../models/JournalEntry.js";

/** Ensure financial uniqueness and lookup indexes without modifying collection data. */
export async function ensureFinanceIndexes(): Promise<void> {
  await Promise.all([ChartOfAccount.createIndexes(), Expense.createIndexes(), ExpensePayment.createIndexes(), FinancialAccount.createIndexes(), FinancialAttachment.createIndexes(), FinancialCategory.createIndexes(), FinancialSettings.createIndexes(), IncomeRecord.createIndexes(), JournalEntry.createIndexes()]);
}
