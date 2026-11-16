import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "../config/env.js";

export function createApiCredential(environment: "test" | "live") {
  const publicId = randomBytes(9).toString("base64url");
  const secret = randomBytes(32).toString("base64url");
  const prefix = `esk_${environment}_${publicId}`;
  const key = `${prefix}.${secret}`;
  return { key, prefix, hashedSecret: hashApiSecret(secret) };
}

export function parseApiCredential(value: string): { prefix: string; environment: "test" | "live"; secret: string } | null {
  const match = /^(esk_(test|live)_[A-Za-z0-9_-]{12})\.([A-Za-z0-9_-]{43})$/.exec(value);
  const prefix = match?.[1];
  const environment = match?.[2];
  const secret = match?.[3];
  if (!prefix || !secret) return null;
  if (environment !== "test" && environment !== "live") return null;
  return {
    prefix,
    environment,
    secret,
  };
}

export function hashApiSecret(secret: string) {
  return createHmac("sha256", env.DEVELOPER_API_KEY_PEPPER ?? env.AUTH_ACCESS_TOKEN_SECRET).update(secret).digest();
}

export function verifyApiSecret(secret: string, storedHash: string) {
  const stored = Buffer.from(storedHash, "hex");
  const presented = hashApiSecret(secret);
  return stored.length === presented.length && timingSafeEqual(stored, presented);
}
