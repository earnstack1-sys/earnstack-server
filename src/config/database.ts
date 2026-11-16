import mongoose from "mongoose";
import { env } from "./env.js";
import { logger } from "./logger.js";
import { disableRetryableWrites } from "./mongo-uri.js";

export async function connectDatabase(): Promise<void> {
  if (mongoose.connection.readyState === 1) return;
  await mongoose.connect(disableRetryableWrites(env.MONGODB_URI), {
    autoIndex: env.NODE_ENV !== "production",
    retryWrites: false,
  });
  logger.info("MongoDB connection established");
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
}
