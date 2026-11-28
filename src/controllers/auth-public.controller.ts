import { randomBytes, randomInt } from "node:crypto";
import type { RequestHandler } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { corsOrigins, env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { User, UserRole } from "../models/User.js";
import { AuthSession } from "../models/AuthSession.js";
import {
  escapeEmailHtml,
  renderEmail,
  sendEmail,
} from "../services/email.service.js";
import { ApiError } from "../utils/ApiError.js";

const signupSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(254),
  password: z
    .string()
    .min(12)
    .max(128)
    .regex(/[A-Z]/)
    .regex(/[a-z]/)
    .regex(/[0-9]/)
    .regex(/[^A-Za-z0-9\s]/),
  captchaToken: z.string().trim().min(1).max(2048).optional(),
});
const emailSchema = z.object({ email: z.string().trim().email().max(254) });
const verifyCodeSchema = z.object({
  email: z.string().trim().email().max(254),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/),
});
const resetSchema = z.object({
  token: z.string().min(1).max(256),
  password: z.string().min(6).max(128),
});

async function verifyWebSignupHuman(
  req: Parameters<RequestHandler>[0],
  token?: string,
): Promise<void> {
  const origin = req.header("origin");
  const isWebSignup =
    req.header("x-earnstack-web-signup") === "1" ||
    Boolean(origin && corsOrigins.includes(origin));
  if (!isWebSignup) return;

  if (!env.TURNSTILE_SECRET_KEY) {
    if (env.NODE_ENV === "development" && !token) return;
    throw new ApiError(
      503,
      "Human verification is not configured yet. Please try again later.",
      "CAPTCHA_UNAVAILABLE",
    );
  }
  if (!token)
    throw new ApiError(
      400,
      "Complete the human verification before creating your account.",
      "CAPTCHA_REQUIRED",
    );

  let response: Response;
  try {
    response = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          secret: env.TURNSTILE_SECRET_KEY,
          response: token,
        }),
        signal: AbortSignal.timeout(5000),
      },
    );
  } catch {
    throw new ApiError(
      503,
      "Human verification is temporarily unavailable. Please try again.",
      "CAPTCHA_UNAVAILABLE",
    );
  }
  if (!response.ok)
    throw new ApiError(
      503,
      "Human verification is temporarily unavailable. Please try again.",
      "CAPTCHA_UNAVAILABLE",
    );

  const result = (await response.json().catch(() => null)) as {
    success?: boolean;
    hostname?: string;
    action?: string;
  } | null;
  const expectedHostname = origin ? new URL(origin).hostname : undefined;
  if (
    !result?.success ||
    (expectedHostname && result.hostname !== expectedHostname) ||
    result.action !== "signup"
  ) {
    throw new ApiError(
      400,
      "Human verification could not be confirmed. Please complete it again.",
      "CAPTCHA_FAILED",
    );
  }
}

const codeEmail = (name: string, code: string) =>
  renderEmail({
    title: "Welcome to EarnStack",
    recipientName: name,
    contentHtml: `<p>Use this verification code to activate your EarnStack account:</p><p style="font:bold 32px monospace;letter-spacing:8px;color:#ea5808">${code}</p><p>This code expires in 10 minutes.</p>`,
  });

export const signup: RequestHandler = async (req, res) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({
        message:
          "Use a password with at least 12 characters, including an uppercase letter, a lowercase letter, a number and a symbol.",
      });
    return;
  }
  await verifyWebSignupHuman(req, parsed.data.captchaToken);
  const { name, password } = parsed.data;
  const email = parsed.data.email.toLowerCase();
  if (await User.exists({ email })) {
    res.status(409).json({ message: "This email is already registered" });
    return;
  }

  const code = randomInt(100000, 1_000_000).toString();
  const user = await User.create({
    name,
    email,
    password: await bcrypt.hash(password, 12),
    // Public signup is only allowed to create a business owner account.
    role: UserRole.BUSINESS_ADMIN,
    isVerified: false,
    emailVerificationCode: code,
    emailVerificationCodeExpires: new Date(Date.now() + 10 * 60_000),
    status: "pending",
  });

  try {
    await sendEmail({
      to: email,
      from: env.ONBOARDING_EMAIL_FROM,
      subject: "Verify your EarnStack account",
      html: codeEmail(name, code),
    });
  } catch (error) {
    // Preserve the existing signup behavior: account creation succeeds even if email delivery is temporarily unavailable.
    logger.error({ err: error }, "Signup verification email failed");
  }

  res.status(201).json({
    message:
      "Account created successfully. Please check your email for verification code.",
    email,
  });
};

export const verifyEmailCode: RequestHandler = async (req, res) => {
  const parsed = verifyCodeSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({
        message: "Email and a valid 6-digit verification code are required",
      });
    return;
  }
  const user = await User.findOne()
    .where("email")
    .equals(parsed.data.email.toLowerCase())
    .where("emailVerificationCode")
    .equals(parsed.data.code)
    .where("emailVerificationCodeExpires")
    .gt(new Date() as unknown as number);
  if (!user) {
    res.status(400).json({ message: "Invalid or expired verification code" });
    return;
  }
  user.isVerified = true;
  user.status = "active";
  user.set({
    emailVerificationCode: undefined,
    emailVerificationCodeExpires: undefined,
  });
  await user.save();
  res.json({ message: "Email verified successfully", success: true });
};

export const resendVerificationCode: RequestHandler = async (req, res) => {
  const parsed = emailSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: "Email is required" });
    return;
  }
  const email = parsed.data.email.toLowerCase();
  const user = await User.findOne().where("email").equals(email);
  if (!user) {
    res.status(404).json({ message: "User not found" });
    return;
  }
  if (user.isVerified) {
    res.status(400).json({ message: "Email is already verified" });
    return;
  }
  const code = randomInt(100000, 1_000_000).toString();
  user.emailVerificationCode = code;
  user.emailVerificationCodeExpires = new Date(Date.now() + 10 * 60_000);
  await user.save();
  try {
    await sendEmail({
      to: email,
      from: env.ONBOARDING_EMAIL_FROM,
      subject: "New Verification Code",
      html: renderEmail({
        title: "Your new verification code",
        recipientName: user.name,
        contentHtml: `<p>Enter this code to verify your EarnStack account:</p><p style="font:bold 32px monospace;letter-spacing:8px;color:#ea5808">${code}</p><p>This code expires in 10 minutes.</p>`,
      }),
    });
  } catch (error) {
    logger.error({ err: error }, "Verification email resend failed");
    res.status(500).json({ message: "Failed to send verification email" });
    return;
  }
  res.json({ message: "New verification code sent to your email" });
};

export const resendVerificationLink: RequestHandler = async (req, res) => {
  const parsed = emailSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: "Email is required" });
    return;
  }
  const email = parsed.data.email.toLowerCase();
  const user = await User.findOne().where("email").equals(email);
  if (!user) {
    res.json({
      message: "If this email exists, a verification link has been sent.",
    });
    return;
  }
  if (user.isVerified) {
    res.status(400).json({ message: "Email is already verified." });
    return;
  }
  if (
    user.lastVerificationEmailSentAt &&
    Date.now() - user.lastVerificationEmailSentAt.getTime() < 60_000
  ) {
    res
      .status(429)
      .json({ message: "Please wait before requesting another email" });
    return;
  }
  const token = randomBytes(32).toString("hex");
  user.emailVerificationCode = token;
  user.emailVerificationCodeExpires = new Date(Date.now() + 60 * 60_000);
  user.lastVerificationEmailSentAt = new Date();
  await user.save();
  const verifyUrl = `${env.CLIENT_APP_URL}/verify-email?token=${encodeURIComponent(token)}`;
  try {
    await sendEmail({
      to: email,
      from: env.ONBOARDING_EMAIL_FROM,
      subject: "Verify your EarnStack account",
      html: renderEmail({
        title: "Verify your EarnStack account",
        recipientName: user.name,
        contentHtml:
          "<p>Confirm your email address to finish setting up your EarnStack account.</p>",
        action: { label: "Verify email", url: verifyUrl },
      }),
    });
  } catch (error) {
    logger.error({ err: error }, "Verification link email failed");
    res.status(500).json({ message: "Failed to resend verification email" });
    return;
  }
  res.json({ message: "Verification email resent successfully." });
};

export const verifyEmailLink: RequestHandler = async (req, res) => {
  const token = typeof req.query.token === "string" ? req.query.token : "";
  if (!token) {
    res.status(400).json({ message: "Verification token is required" });
    return;
  }
  const user = await User.findOne()
    .where("emailVerificationCode")
    .equals(token)
    .where("emailVerificationCodeExpires")
    .gt(new Date() as unknown as number);
  if (!user) {
    res.status(400).json({ message: "Invalid or expired verification link" });
    return;
  }
  user.isVerified = true;
  user.status = "active";
  user.set({
    emailVerificationCode: undefined,
    emailVerificationCodeExpires: undefined,
  });
  await user.save();
  res.json({ message: "Email verified successfully", success: true });
};

export const forgotPassword: RequestHandler = async (req, res) => {
  const parsed = emailSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: "Email is required" });
    return;
  }
  const email = parsed.data.email.toLowerCase();
  const genericMessage = "If an account exists, a reset link has been sent";
  const user = await User.findOne().where("email").equals(email);
  if (!user) {
    res.json({ message: genericMessage });
    return;
  }
  const token = randomBytes(32).toString("hex");
  user.resetPasswordToken = token;
  user.resetPasswordExpires = new Date(Date.now() + 60 * 60_000);
  await user.save();
  const resetUrl = `${env.CLIENT_APP_URL}/auth/reset-password?token=${encodeURIComponent(token)}`;
  try {
    await sendEmail({
      to: email,
      from: env.EMAIL_FROM,
      subject: "Reset your EarnStack password",
      html: renderEmail({
        title: "Reset your EarnStack password",
        recipientName: user.name,
        contentHtml:
          "<p>We received a request to change your password. Use the button below to continue. If you did not request this, you can ignore this email.</p>",
        action: { label: "Reset password", url: resetUrl },
      }),
    });
  } catch (error) {
    // Keep the response identical for known and unknown accounts.
    logger.error({ err: error }, "Password reset email delivery failed");
  }
  res.json({ message: genericMessage });
};

export const resetPassword: RequestHandler = async (req, res) => {
  const parsed = resetSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({
        message: "Token and a password of at least 6 characters are required",
      });
    return;
  }
  const user = await User.findOne()
    .where("resetPasswordToken")
    .equals(parsed.data.token)
    .where("resetPasswordExpires")
    .gt(new Date() as unknown as number);
  if (!user) {
    res.status(400).json({ message: "Invalid or expired reset token" });
    return;
  }
  user.password = await bcrypt.hash(parsed.data.password, 12);
  user.set({ resetPasswordToken: undefined, resetPasswordExpires: undefined });
  await user.save();
  await AuthSession.updateMany(
    { userId: user._id, revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date() } },
  );
  try {
    await sendEmail({
      to: user.email ?? "",
      subject: "Your EarnStack password was changed",
      html: renderEmail({
        title: "Your password was changed",
        recipientName: user.name,
        contentHtml: `<p>Your EarnStack password was successfully changed.</p><p>If you did not make this change, contact <a href="mailto:${env.CONTACT_EMAIL}">${escapeEmailHtml(env.CONTACT_EMAIL)}</a> immediately.</p>`,
      }),
    });
  } catch (error) {
    logger.warn({ err: error }, "Password reset confirmation email failed");
  }
  res.json({ message: "Password reset successfully! You can now log in." });
};
