import assert from "node:assert/strict";
import test from "node:test";
import { disableRetryableWrites } from "./mongo-uri.js";

test("adds retryWrites=false when the connection URI has no options", () => {
  assert.equal(
    disableRetryableWrites("mongodb://localhost:27017/earnstack"),
    "mongodb://localhost:27017/earnstack?retryWrites=false",
  );
});

test("replaces conflicting retryWrites values and keeps other options", () => {
  assert.equal(
    disableRetryableWrites("mongodb+srv://cluster.example/earnstack?retryWrites=true&w=majority&RETRYWRITES=true"),
    "mongodb+srv://cluster.example/earnstack?w=majority&retryWrites=false",
  );
});

test("preserves URI fragments while forcing retryable writes off", () => {
  assert.equal(
    disableRetryableWrites("mongodb://localhost/earnstack?appName=store#fragment"),
    "mongodb://localhost/earnstack?appName=store&retryWrites=false#fragment",
  );
});
