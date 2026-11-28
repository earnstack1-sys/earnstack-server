import dotenv from "dotenv";
import { z } from "zod";

// cPanel production deployments use .env.prod; local development uses .env.
// Values already supplied by the host environment take precedence.
dotenv.config({
  path: process.env.NODE_ENV === "production" ? ".env" : ".env",
});

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  MONGODB_URI: z.string().min(1, "MONGODB_URI is required"),
  CORS_ORIGINS: z.string().default("http://localhost:3000"),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  REQUEST_BODY_LIMIT: z.string().default("1mb"),
  RESEND_API_KEY: z.string().optional(),
  SENDBYTE_API_KEY: z.string().optional(),
  TURNSTILE_SECRET_KEY: z.string().trim().min(1).optional(),
  SENDBYTE_FROM: z.string().default("EarnStack <hello@mailsend.earnstack.ng>"),
  SENDCHAMP_API_KEY: z.string().optional(),
  SENDCHAMP_SENDER_NAME: z.string().default("Earnstackng"),
  SENDCHAMP_ROUTE: z.string().default("international"),
  EARNSTACK_WHATSAPP_CAMPAIGN_TEMPLATE: z
    .string()
    .trim()
    .min(1)
    .default("earnstack_marketing_campaign"),
  PAYSTACK_SECRET_KEY: z.string().optional(),
  PAYSTACK_PUBLIC_KEY: z.string().optional(),
  CRON_SECRET: z.string().min(32).optional(),
  SES_SNS_TOPIC_ARN: z.string().optional(),
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
  EMAIL_SERVER_URL: z.string().url().optional(),
  INTERNAL_API_KEY: z.string().optional(),
  CONTACT_EMAIL: z.string().email().default("earnstack1@gmail.com"),
  EMAIL_FROM: z.string().default("EarnStack <no-reply@sendmail.earnstack.ng>"),
  ONBOARDING_EMAIL_FROM: z
    .string()
    .default("Earnstack <onboarding@sendmail.earnstack.ng>"),
  CLIENT_APP_URL: z.string().url().default("http://localhost:3000"),
  GOOGLE_CLIENT_ID: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().trim().min(1).optional(),
  ),
  GOOGLE_CLIENT_SECRET: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().trim().min(1).optional(),
  ),
  GOOGLE_CALLBACK_URL: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().url().optional(),
  ),
  STORE_BASE_DOMAIN: z
    .string()
    .regex(/^[a-z0-9.-]+$/)
    .default("earnstack.ng"),
  DEVELOPER_API_KEY_PEPPER: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(32).optional(),
  ),
  MARKETING_CREDENTIAL_ENCRYPTION_KEY: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(32).optional(),
  ),
  EARNSTACK_WHATSAPP_ACCESS_TOKEN: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  EARNSTACK_WHATSAPP_PHONE_NUMBER_ID: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  EARNSTACK_WHATSAPP_BUSINESS_ACCOUNT_ID: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  EARNSTACK_WHATSAPP_CASHBACK_CREDIT_TEMPLATE: z
    .string()
    .trim()
    .min(1)
    .default("earnstack_cashback_credit"),
  EARNSTACK_WHATSAPP_CASHBACK_DEBIT_TEMPLATE: z
    .string()
    .trim()
    .min(1)
    .default("earnstack_cashback_debit"),
  EARNSTACK_WHATSAPP_TEMPLATE_LANGUAGE: z
    .string()
    .trim()
    .min(2)
    .default("en_US"),
  DEEPSEEK_API_KEY: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  DEEPSEEK_BASE_URL: z
    .string()
    .url()
    .refine(
      (value) => new URL(value).protocol === "https:",
      "DEEPSEEK_BASE_URL must use HTTPS",
    )
    .default("https://api.deepseek.com"),
  DEEPSEEK_CHAT_MODEL: z.string().trim().min(1).default("deepseek-v4-flash"),
  AUTH_ACCESS_TOKEN_SECRET: z
    .string()
    .min(32, "AUTH_ACCESS_TOKEN_SECRET must contain at least 32 characters"),
  ADMIN_BOOTSTRAP_EMAIL: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().trim().email().optional(),
  ),
  ADMIN_BOOTSTRAP_NAME: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().trim().min(1).max(120).optional(),
  ),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  const issues = parsed.error.issues
    .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
    .join("; ");
  throw new Error(`Invalid server environment: ${issues}`);
}

export const env = parsed.data;
export const corsOrigins = [
  ...new Set([
    ...env.CORS_ORIGINS.split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
    new URL(env.CLIENT_APP_URL).origin,
  ]),
];
