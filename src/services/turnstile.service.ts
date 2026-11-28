import type { Request } from "express";
import { corsOrigins, env } from "../config/env.js";
import { ApiError } from "../utils/ApiError.js";

export type HumanVerificationAction =
  | "signup"
  | "signin"
  | "staff_signin"
  | "support_pin"
  | "admin_signin";

export async function verifyHuman(
  req: Request,
  token: string | undefined,
  action: HumanVerificationAction,
): Promise<void> {
  const origin = req.header("origin");
  // Native app requests do not include a browser Origin. Turnstile protects
  // browser-based auth only; mobile auth must not launch a web challenge.
  const isWebRequest = Boolean(origin && corsOrigins.includes(origin));
  if (!isWebRequest) return;
  if (!env.TURNSTILE_SECRET_KEY) {
    throw new ApiError(503, "Human verification is not configured yet. Please try again later.", "CAPTCHA_UNAVAILABLE");
  }
  if (!token) throw new ApiError(400, "Complete the human verification before continuing.", "CAPTCHA_REQUIRED");

  let response: Response;
  try {
    response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY, response: token }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw new ApiError(503, "Human verification is temporarily unavailable. Please try again.", "CAPTCHA_UNAVAILABLE");
  }
  if (!response.ok) throw new ApiError(503, "Human verification is temporarily unavailable. Please try again.", "CAPTCHA_UNAVAILABLE");

  const result = await response.json().catch(() => null) as { success?: boolean; hostname?: string; action?: string } | null;
  const expectedHostname = origin ? new URL(origin).hostname : undefined;
  const allowedHostnames = new Set(corsOrigins.map((allowedOrigin) => new URL(allowedOrigin).hostname));
  if (
    !result?.success ||
    !result.hostname ||
    !allowedHostnames.has(result.hostname) ||
    (expectedHostname && result.hostname !== expectedHostname) ||
    result.action !== action
  ) {
    throw new ApiError(400, "Human verification could not be confirmed. Please complete it again.", "CAPTCHA_FAILED");
  }
}
