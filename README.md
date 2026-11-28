# EarnStack API server

Standalone Node.js and Express API using TypeScript, ES modules, and the existing MongoDB/Mongoose model definitions.

## Requirements

- Node.js 20 or newer
- The existing EarnStack MongoDB connection string

## Local setup

1. Copy `.env.example` to `.env` and set `MONGODB_URI` to the existing EarnStack database. Do not use a new database name for production data.
2. Install dependencies with `npm install`.
3. Start the API with `npm run dev`.
4. `GET http://localhost:4000/api/v1/health` reports process health; `/api/v1/ready` reports MongoDB readiness.

The public contact form is served at `POST /api/v1/contact`. Configure `RESEND_API_KEY` on the server; the endpoint is rate limited and validates and escapes submitted content before sending email.

Public account onboarding and recovery are served under `/api/v1/auth`: `signup`, `verify-with-code`, `verify-email`, `resend-verification-code`, `resend-verification`, `forgot-password`, and `reset-password`. Set `CLIENT_APP_URL` to the deployed web client origin so emailed links return to the correct site. Password hashes continue to use bcrypt so existing accounts and new signup hashes share the current credential format.

Login, staff login, support-PIN login, session refresh/rotation, logout, session retrieval, and password change are also exposed under `/api/v1/auth`. Access tokens last 15 minutes; refresh tokens are stored as hashes in the new `authsessions` collection and rotated on refresh. Set `AUTH_ACCESS_TOKEN_SECRET` to a unique random secret of at least 32 characters. The web client keeps access tokens in memory and uses an HttpOnly refresh cookie; mobile clients identify with `x-client-type: mobile` and keep the returned refresh token in secure device storage.

Cloudflare Turnstile verification is required by the API for account signup and password, Google, staff, support-PIN, and platform-admin sign-in. Set `TURNSTILE_SECRET_KEY` on the API, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` on the web client, and the same public site key as `EXPO_PUBLIC_TURNSTILE_SITE_KEY` in the mobile app. The Turnstile site must allow the deployed web-client hostname.

Authenticated business profile reads, updates, account deletion, and logo upload are at `/api/v1/user/me` and `/api/v1/user/upload-logo`. Configure the Cloudinary values before logo uploads can run. Support PIN generation is `POST /api/v1/security/generate-pin`.

Business APIs are grouped under `/api/v1/business`: business setup/read, customers and their wallets/transactions, staff, cashback settings and transaction entry, campaigns, and business/cashback analytics. The server verifies ownership and role from the access token for every protected request. Wallet balance changes and their ledger entries are committed in one MongoDB transaction. `POST /api/v1/business/wallet/transaction` requires an `Idempotency-Key` header; retries with the same key and request return the original ledger entry without applying the balance change twice.

Marketing Foundation Phase 1 is served from `/api/v1/business/campaigns`: campaign creation is idempotent, recipients are persisted, scheduled email campaigns run through the configured delivery provider, and CRM segments use customer/invoice records. Campaign list, recipient delivery analytics, marketing overview and audience segments are available at `GET /campaigns`, `GET /campaigns/:id/recipients`, `GET /campaigns/overview`, and `GET /campaigns/segments`. Delivery events from signed SES/SNS webhooks update the recipient history. Campaign sends respect the existing daily email quota and include an unsubscribe link. The current delivery channel is email; WhatsApp Cloud API setup/templates/consent, SMS, durable workflow automation, abandoned-cart recovery (the app has no online-cart model yet), and campaign revenue attribution are later phases and are not represented as implemented.

Invoice and quotation workflows are served by Express at `/api/v1/invoices`: structured drafts, 24 built-in designs, server-rendered PDF previews/downloads, issuing and revision snapshots, customer email delivery, partial payment entries with required idempotency keys, hashed public links, quotation approval/conversion, and business-scoped reporting. `POST /api/v1/invoices/preview` returns an `application/pdf`; authenticated invoice PDFs are available at `/api/v1/invoices/:id/pdf`. Public invoice and quote pages are under `/api/v1/public/invoices`. Automatic email reminders are checked hourly when `RESEND_API_KEY` is configured; a business can enable reminders per issued invoice. WhatsApp delivery and private attachment upload/download are not wired in this release.

Inventory Phase 1 is at `/api/v1/inventory`: business-scoped product and variant catalogue, categories, automatic Main Warehouse, additional warehouses, location balances, stock receipts/issues, immutable movement history, weighted-average cost valuation, dashboard totals/alerts, and administrator-controlled negative-stock behavior. Every stock-changing request requires `Idempotency-Key`. The balance update uses an optimistic version compare-and-set with a recoverable pending movement journal; startup creates inventory indexes without dropping collections. Product creation does not create stock; record opening quantity as an `opening_stock` movement. Products without stock or transaction history can be permanently deleted from the inventory, central catalogue, or online store product lists. Products referenced by inventory movements, stock, or online-store orders are protected from permanent deletion; clear remaining stock and archive them to preserve the audit trail. Draft invoices do not change inventory. Purchase orders, transfers, stock counts, batch/expiry/serial flows, and automatic sale-to-stock integration are later phases and are not implemented.

Finance Phase 1 is at `/api/v1/finance`: business-scoped chart of accounts and categories, cash/bank accounts, opening balances, account transfers, expense drafts and approval, private receipt attachments, partial expense payments, income records, a journal-backed transaction ledger, manual balanced journals, reversals, and an overview derived from posted journal entries. Accrual accounting is the default; businesses can select cash or accrual basis and a base currency before creating financial records. Posted entries are corrected by reversal entries. Writes that affect financial accounts require MongoDB transactions, so the MongoDB deployment must support transactions (for example, a replica set). Receipt files are stored privately in MongoDB, limited to PDF/JPEG/PNG and 10 MB each.

The finance overview currently reflects Finance-owned journal entries only. Existing invoice issues/payments and inventory movements are not yet posted into the finance ledger, and inventory-cost COGS, complete financial statements, reconciliation, and multi-currency accounting are not implemented. Do not interpret the current overview as a complete company balance sheet or profit-and-loss statement.

Payment Foundation Phase 1 is at `/api/v1/payments`: central transaction records, idempotent manual payment entry, invoice-payment links into the shared transaction ledger, transaction history, date-filterable overview aggregates, explicit verification status, separate settlement status, and payment audit events. Pending manual payments can be confirmed by a business administrator. The pre-existing `Payment` collection remains reserved for platform subscription charges; payment foundation records live in `paymenttransactions` and do not alter that legacy data. Gateway checkout/webhooks, Flutterwave, provider-specific credential storage, refunds, payment links, settlement imports/reconciliation, payment-to-finance posting, and POS/order connections are follow-on phases and are not implemented yet.

Reporting Foundation is served from `/api/v1/reports`: overview, revenue, sales, expenses, posted-ledger Profit & Loss activity, and a prior-day business summary. Report periods use Africa/Lagos local calendar dates. Reports keep issued invoice value, collected payments, ledger revenue, and approved expenses separate. Profit and gross profit are explicitly unavailable while invoice-to-ledger and inventory COGS integrations are missing; the daily summary is marked provisional because accounting period close is not implemented. Report evidence includes source references to posted journals and invoice records. DeepSeek, forecasts, exports, custom reports, and scheduled report delivery are not implemented.

## Platform administration

The separate administrator portal is available at `/admin`; its API is mounted at `/api/admin` and uses its own administrator session, separate from business-user sessions. Sign in at `/admin/login` with the existing active, verified `PLATFORM_ADMIN` account's email and password. When no Super Admin portal account exists, a successful login links that existing account automatically; it reuses the stored password hash without changing the user record or password. If multiple platform admins exist, set `ADMIN_BOOTSTRAP_EMAIL` to the exact account allowed to perform this first login. Alternatively, run `npm run admin:bootstrap` to link the eligible existing account explicitly. The portal checks that the linked account remains active and retains its `PLATFORM_ADMIN` role, and does not create a second Super Admin. Super Admins can create ordinary Admin and read-only-by-default Support Admin accounts. Administrator sessions use a separate HttpOnly cookie and are revoked when an administrator is suspended.

Administrators can inspect businesses, subscription state, users/customers, invoices, inventory, online orders, expenses, wallet activity, verified subscription payments, modules, and audit history. The Data models browser covers application models while hiding authentication/session records, credentials, secret fields, and binary attachment data. Admins can edit schema-safe fields; only Super Admins can permanently delete records, and records with model references cannot be deleted. Every edit and deletion requires a reason and is audited. Payment, wallet, and audit history remains read-only. Promotion campaigns extend the existing `SubscriptionPromotion` source of truth used by subscription checkout; successful redemption is still recorded only after the existing payment-verification flow succeeds. Business inspection remains read-only outside the Data models browser. No bootstrap, migration, or database operation is run automatically by server startup.nted.

Subscription plans keep Cashback and Invoicing as the two visible included features. Customer Management is a system-managed capability required by cashback: it is always available to businesses with active subscription access, is not shown as a selectable feature, and does not use one of the three optional module slots. Existing customer data and subscription selections are not migrated or rewritten; legacy selections containing `crm` retain customer access, and future module selections use the new three-optional-module list.nted.

Subscription lookup/activation lives under `/api/v1/subscriptions`. Platform payment verification is `POST /api/v1/platform/paystack`; it authenticates the business owner and verifies the reference with Paystack before clearing debt. Set `PAYSTACK_SECRET_KEY` on this server. Scheduled platform endpoints are `POST /api/v1/platform/calculate-weekly` and `/api/v1/platform/enforce-block`; both require `Authorization: Bearer <CRON_SECRET>`. Point the existing scheduler at these Express URLs and configure the same secret in its request credentials.

SES/SNS delivery events are received at `POST /api/v1/webhooks/ses`. Set `SES_SNS_TOPIC_ARN` to the exact SNS topic ARN. The Next.js SES URL now relays to this endpoint for existing SNS subscriptions while they are moved. Notifications are signature-checked before changing campaign logs or customer email status.

Online Store is served at `/api/v1/business/store` with public storefronts at `/store/:slug` and `:slug.earnstack.ng`. Store orders support guest checkout, inventory deduction/restocking, idempotency, discounts, delivery settings, and order status management. When a new order is committed, an email notification is sent to the store contact email (falling back to the business email); configure `RESEND_API_KEY` for delivery. The dashboard's Store orders page also refreshes every 30 seconds while open and flags newly received orders. Product images are uploaded to Cloudinary using the server-side `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` configuration. The product catalogue uploads an image immediately on selection through the authenticated, rate-limited `POST /api/v1/products/image-upload` endpoint, reports browser upload progress, and saves the returned Cloudinary URL with the product only after upload succeeds. Checkout currently offers pickup, pay-on-delivery, or bank-transfer confirmation; it does not collect online payments. Store checkout and order cancellation use MongoDB transactions, so the deployment must support transactions (for example, a replica set). To enable subdomains in production, point wildcard DNS (`*.earnstack.ng`) to the web deployment, configure wildcard TLS, and set `STORE_BASE_DOMAIN` and `NEXT_PUBLIC_STORE_DOMAIN` to the same apex domain. The path-based storefront works independently of wildcard DNS.

API & Integrations is available from the dashboard after a business owner activates the module. Owners can create named integrations and live or test keys, scope and rename keys, set expiry dates, rotate with a bounded transition period, revoke immediately, and archive inactive keys. Only HMAC-SHA256 hashes are stored; each plaintext key is returned once. The dedicated public API is mounted at `/v1` (for example, `https://api.earnstack.ng/v1` behind the production API gateway). Implemented operations are `GET /business`, `GET /products`, `GET /products/:id`, `GET /inventory`, `GET /inventory/:productId`, `GET /customers`, `GET /cashback/customers/:customerId/balance`, `GET /cashback/customers/:customerId/transactions`, `POST /cashback/earn`, and `POST /cashback/redeem`. Cashback earning uses the business's existing flat/range rules; redemption checks and debits the wallet atomically. Both write operations require an `Idempotency-Key` and transaction reference. Call redemption only after the linked sale is finalized. Cashback writes use MongoDB transactions, so the deployment must support transactions (for example, a replica set). Available scopes are shown in the developer dashboard and are restricted to enabled or system-managed modules. Default per-key limits are 300 requests per minute for live keys and 30 for test keys; counters are stored in MongoDB and expire automatically. Request metadata is retained for 180 days without request bodies or authorization headers. Live API access requires HTTPS. Test keys are isolated to `GET /test` and cannot read or mutate production records; a full sandbox, order management, sales management, payment processing, webhooks, and SDKs are not yet implemented. The OpenAPI 3.1 document is available at `/v1/openapi.json`.

Staff management is available at `/api/v1/business/staff`: business owners assign staff/admin roles, team admins can manage standard staff and review leave, and staff can submit leave requests. Sensitive business finance, payments, reporting, and settings remain owner-only; attendance, payroll, and commissions are not implemented.

Build with `npm run build`; run the compiled server with `npm start`.

The OpenAPI 3.1 endpoint reference is in [`openapi.yaml`](./openapi.yaml).

## Environment

| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | `development`, `test`, or `production` |
| `PORT` | HTTP listen port (default 4000) |
| `MONGODB_URI` | Existing MongoDB connection URI; required |
| `CORS_ORIGINS` | Comma-separated exact web client origins |
| `LOG_LEVEL` | Pino logging threshold |
| `REQUEST_BODY_LIMIT` | Express JSON/form body size limit |
| `RESEND_API_KEY` | Server-only API key for Resend email delivery |
| `CONTACT_EMAIL` | Destination address for contact form messages |
| `EMAIL_FROM` | Default server email sender |
| `ONBOARDING_EMAIL_FROM` | Signup and verification email sender |
| `CLIENT_APP_URL` | Public web origin used to build email links |
| `TURNSTILE_SECRET_KEY` | Server-only Cloudflare Turnstile verification secret; required for signup and sign-in |
| `STORE_BASE_DOMAIN` | Apex domain used to build storefront subdomain links |
| `DEVELOPER_API_KEY_PEPPER` | Optional stable 32-character minimum secret used to hash API key credentials; keep it private and stable |
| `PAYSTACK_SECRET_KEY` | Server-only key used to verify Paystack transactions |
| `PAYSTACK_PUBLIC_KEY` | Paystack public key, kept outside browser code |
| `ADMIN_BOOTSTRAP_EMAIL` | Optional email of the existing `PLATFORM_ADMIN` to link when more than one exists |
| `ADMIN_BOOTSTRAP_NAME` | Optional display name for the linked Super Admin portal account |
| `CRON_SECRET` | Secret for scheduled platform endpoints; configure the scheduler with it |
| `SES_SNS_TOPIC_ARN` | Expected SNS topic ARN for signed SES event notifications |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary account used for business logo uploads |
| `CLOUDINARY_API_KEY` | Cloudinary server API key |
| `CLOUDINARY_API_SECRET` | Cloudinary server API secret |

## Migration status

Express owns the active login and token session flows, contact, user profile/account operations, business operations, customer/staff management, wallet transactions, campaigns, analytics, subscriptions, platform payment verification, scheduled platform jobs, and signed SES webhook handling. The client calls the versioned Express API directly; the old Next.js API handlers are retired with HTTP 410 except the SES and unsubscribe compatibility relays. Startup migrations are additive and repeat-safe; no existing campaign, customer, or financial record is deleted.

Existing NextAuth cookies are not migrated into Express sessions. Existing users keep their password hashes and records but must sign in again to establish an Express session. Before production cutover, configure the deployed `NEXT_PUBLIC_API_URL`, server CORS origins, Cloudinary credentials, cron scheduler URL/secret, and SNS subscription URL. The legacy subscription payment callback remains unverified because its old verification endpoint and provider configuration were absent.
