import { LoginAttempt } from "../models/LoginAttempt.js";

export async function ensureAuthSecurityIndexes(): Promise<void> {
  await LoginAttempt.createIndexes();
}
