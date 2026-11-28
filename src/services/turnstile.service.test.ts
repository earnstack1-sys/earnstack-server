import assert from "node:assert/strict";
import { test } from "node:test";
import type { Request } from "express";
import { ApiError } from "../utils/ApiError.js";

process.env.NODE_ENV = "test";
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/earnstack-test";
process.env.CLIENT_APP_URL = "https://earnstack.test";
process.env.CORS_ORIGINS = "https://earnstack.test";
process.env.AUTH_ACCESS_TOKEN_SECRET = "test-secret-value-that-is-at-least-32-characters";
process.env.TURNSTILE_SECRET_KEY = "test-turnstile-secret";

const { verifyHuman } = await import("./turnstile.service.js");

function request(origin?: string): Request {
  return {
    header: (name: string) => name === "origin" ? origin : undefined,
  } as Request;
}

test("requires a token even when the request has no browser origin", async () => {
  await assert.rejects(
    verifyHuman(request(), undefined, "signup"),
    (error: unknown) =>
      error instanceof ApiError &&
      error.statusCode === 400 &&
      error.code === "CAPTCHA_REQUIRED",
  );
});

test("accepts only a verified token with an allowed hostname and matching action", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    success: true,
    hostname: "earnstack.test",
    action: "signin",
  }), { status: 200 });

  try {
    await verifyHuman(request(), "one-time-token", "signin");
    await assert.rejects(
      verifyHuman(request(), "one-time-token", "signup"),
      (error: unknown) => error instanceof ApiError && error.code === "CAPTCHA_FAILED",
    );
    globalThis.fetch = async () => new Response(JSON.stringify({
      success: true,
      hostname: "untrusted.test",
      action: "signin",
    }), { status: 200 });
    await assert.rejects(
      verifyHuman(request(), "one-time-token", "signin"),
      (error: unknown) => error instanceof ApiError && error.code === "CAPTCHA_FAILED",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
