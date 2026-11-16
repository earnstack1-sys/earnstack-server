import assert from "node:assert/strict";
import test from "node:test";
import { RESERVED_STORE_SLUGS, slugFromBusinessName, validateStoreSlug } from "./store-slug.service.js";

test("generates lowercase safe slugs without changing the registered name", () => {
  assert.equal(slugFromBusinessName("Marielle Beauty"), "marielle-beauty");
  assert.equal(slugFromBusinessName("John's Electronics"), "johns-electronics");
  assert.equal(slugFromBusinessName("  The---Food Place! "), "the-food-place");
  assert.equal(slugFromBusinessName("Café déjà vu"), "cafe-deja-vu");
});

test("validates URL-safe slugs and protects reserved routes", () => {
  assert.equal(validateStoreSlug("my-store-2"), "my-store-2");
  for (const slug of RESERVED_STORE_SLUGS) {
    assert.throws(() => validateStoreSlug(slug), { code: "RESERVED_STORE_SLUG" });
  }
  assert.throws(() => validateStoreSlug("-bad-"), { code: "INVALID_STORE_SLUG" });
});
