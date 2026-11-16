export const DEVELOPER_API_OPENAPI = {
  openapi: "3.1.0",
  info: {
    title: "EarnStack Developer API",
    version: "1.0.0",
    description: "Business-scoped API. Operations depend on API key scopes and enabled EarnStack modules.",
  },
  servers: [
    { url: "https://api.earnstack.ng/v1", description: "Production (configure the API gateway for this host)" },
    { url: "http://localhost:4000/v1", description: "Local development" },
  ],
  security: [{ bearerAuth: [] }],
  paths: {
    "/test": {
      get: {
        security: [{ bearerAuth: [] }],
        summary: "Verify a test credential",
        description: "Test keys may call this connectivity endpoint only; they cannot access live business records.",
        responses: {
          "200": { description: "Test API credential is valid" },
          "401": { description: "Invalid, expired, or revoked API key" },
        },
      },
    },
    "/business": {
      get: {
        summary: "Read limited business profile",
        "x-required-scope": "business:read",
        responses: {
          "200": { description: "Limited business profile" },
          "403": { description: "Scope or API module is not enabled" },
        },
      },
    },
    "/products": {
      get: {
        summary: "List products",
        "x-required-scope": "products:read",
        parameters: [
          { in: "query", name: "page", schema: { type: "integer", minimum: 1, default: 1 } },
          { in: "query", name: "limit", schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } },
          { in: "query", name: "q", schema: { type: "string", maxLength: 100 } },
          { in: "query", name: "sort", schema: { type: "string", enum: ["name", "createdAt", "updatedAt"] } },
          { in: "query", name: "order", schema: { type: "string", enum: ["asc", "desc"] } },
        ],
        responses: { "200": { description: "Paginated product records without cost or inventory valuation fields" } },
      },
    },
    "/products/{id}": {
      get: {
        summary: "Read one product",
        "x-required-scope": "products:read",
        parameters: [{ in: "path", name: "id", required: true, schema: { type: "string" } }],
        responses: { "200": { description: "Product details" }, "404": { description: "Product not found" } },
      },
    },
    "/inventory": {
      get: {
        summary: "List product availability",
        "x-required-scope": "inventory:read",
        parameters: [
          { in: "query", name: "page", schema: { type: "integer", minimum: 1, default: 1 } },
          { in: "query", name: "limit", schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } },
          { in: "query", name: "productId", schema: { type: "string" } },
          { in: "query", name: "q", schema: { type: "string", maxLength: 100 } },
        ],
        responses: { "200": { description: "Paginated stock availability; internal cost values are omitted" } },
      },
    },
    "/inventory/{productId}": {
      get: {
        summary: "Read availability for one product",
        "x-required-scope": "inventory:read",
        parameters: [{ in: "path", name: "productId", required: true, schema: { type: "string" } }],
        responses: { "200": { description: "Stock availability by variant" }, "404": { description: "Inventory not found" } },
      },
    },
    "/customers": {
      get: {
        summary: "List customers",
        "x-required-scope": "customers:read",
        parameters: [
          { in: "query", name: "page", schema: { type: "integer", minimum: 1, default: 1 } },
          { in: "query", name: "limit", schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } },
          { in: "query", name: "q", schema: { type: "string", maxLength: 100 } },
        ],
        responses: { "200": { description: "Paginated business-scoped customer records" } },
      },
    },
    "/cashback/customers/{customerId}/balance": {
      get: {
        summary: "Read a customer's cashback balance",
        "x-required-scope": "cashback:read",
        parameters: [{ in: "path", name: "customerId", required: true, schema: { type: "string", pattern: "^[a-fA-F0-9]{24}$" } }],
        responses: {
          "200": { description: "Customer's current business-scoped cashback balance" },
          "404": { description: "Customer or wallet not found in this business" },
        },
      },
    },
    "/cashback/customers/{customerId}/transactions": {
      get: {
        summary: "List a customer's cashback transactions",
        "x-required-scope": "cashback:read",
        parameters: [
          { in: "path", name: "customerId", required: true, schema: { type: "string", pattern: "^[a-fA-F0-9]{24}$" } },
          { in: "query", name: "page", schema: { type: "integer", minimum: 1, default: 1 } },
          { in: "query", name: "limit", schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } },
        ],
        responses: { "200": { description: "Paginated transactions for this business and customer" } },
      },
    },
    "/cashback/earn": {
      post: {
        summary: "Credit cashback for a completed purchase",
        description: "Cashback is calculated using the business's configured rules. Reusing an idempotency key with different request data returns 409.",
        "x-required-scope": "cashback:earn",
        parameters: [{
          in: "header",
          name: "Idempotency-Key",
          required: true,
          schema: { type: "string", minLength: 1, maxLength: 200 },
        }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["customerId", "purchaseAmount", "reference"],
                properties: {
                  customerId: { type: "string", pattern: "^[a-fA-F0-9]{24}$" },
                  purchaseAmount: { type: "number", exclusiveMinimum: 0 },
                  reference: { type: "string", minLength: 1, maxLength: 160 },
                },
              },
            },
          },
        },
        responses: {
          "201": { description: "Cashback earned and wallet updated atomically" },
          "200": { description: "Previously completed idempotent request returned" },
          "400": { description: "Invalid request or missing idempotency key" },
          "409": { description: "Idempotency key reused for different request data" },
        },
      },
    },
    "/cashback/redeem": {
      post: {
        summary: "Redeem from a customer's cashback balance",
        description: "Call after the related sale is finalized. The balance check, ledger entry, and wallet debit are atomic. Insufficient balances are rejected.",
        "x-required-scope": "cashback:redeem",
        parameters: [{
          in: "header",
          name: "Idempotency-Key",
          required: true,
          schema: { type: "string", minLength: 1, maxLength: 200 },
        }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["customerId", "amount", "reference"],
                properties: {
                  customerId: { type: "string", pattern: "^[a-fA-F0-9]{24}$" },
                  amount: { type: "number", exclusiveMinimum: 0 },
                  reference: { type: "string", minLength: 1, maxLength: 160 },
                },
              },
            },
          },
        },
        responses: {
          "201": { description: "Cashback redeemed and wallet updated atomically" },
          "200": { description: "Previously completed idempotent request returned" },
          "400": { description: "Invalid request, missing idempotency key, or insufficient balance" },
          "409": { description: "Idempotency key reused for different request data" },
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "EarnStack API key" },
    },
  },
} as const;
