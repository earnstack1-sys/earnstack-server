import assert from "node:assert/strict";
import test from "node:test";
import { decryptMarketingCredential, encryptMarketingCredential } from "./marketing-credential-crypto.js";

test("marketing credentials encrypt and decrypt with the configured key", () => {
  const secret = "resend-secret-value";
  const key = "a-stable-key-material-longer-than-32-characters";
  const encrypted = encryptMarketingCredential(secret, key);

  assert.notEqual(encrypted, secret);
  assert.equal(decryptMarketingCredential(encrypted, key), secret);
});

test("marketing credentials reject a wrong key and tampered ciphertext", () => {
  const encrypted = encryptMarketingCredential("provider-token", "a-stable-key-material-longer-than-32-characters");

  assert.throws(() => decryptMarketingCredential(encrypted, "another-stable-key-material-longer-than-32"));
  assert.throws(() => decryptMarketingCredential(`${encrypted.slice(0, -1)}x`, "a-stable-key-material-longer-than-32-characters"));
});
