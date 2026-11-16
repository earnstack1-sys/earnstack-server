import assert from "node:assert/strict";
import test from "node:test";
import { createApiCredential, parseApiCredential, verifyApiSecret } from "./developer-api-key.service.js";

test("API keys use recognizable prefixes and cryptographically random secret material", () => {
  const first = createApiCredential("live");
  const second = createApiCredential("live");
  const parsed = parseApiCredential(first.key);
  assert.ok(parsed);
  assert.equal(parsed.environment, "live");
  assert.equal(parsed.prefix, first.prefix);
  assert.equal(first.key.startsWith("esk_live_"), true);
  assert.notEqual(first.key, second.key);
  assert.equal(verifyApiSecret(parsed.secret, first.hashedSecret.toString("hex")), true);
  assert.equal(verifyApiSecret(second.key.split(".")[1] ?? "", first.hashedSecret.toString("hex")), false);
});

test("API credential parser rejects malformed and wrong-environment prefixes", () => {
  assert.equal(parseApiCredential("esk_live_predictable.secret"), null);
  assert.equal(parseApiCredential("Bearer esk_live_short.secret"), null);
});
