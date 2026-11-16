import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

function deriveKey(keyMaterial: string): Buffer {
  if (keyMaterial.length < 32) throw new Error("Marketing credential encryption key must contain at least 32 characters");
  return createHash("sha256").update(`earnstack:marketing-credentials:v1:${keyMaterial}`).digest();
}

export function encryptMarketingCredential(value: string, keyMaterial: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(keyMaterial), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return `v1:${iv.toString("base64url")}:${cipher.getAuthTag().toString("base64url")}:${ciphertext.toString("base64url")}`;
}

export function decryptMarketingCredential(value: string, keyMaterial: string): string {
  const [version, ivText, tagText, ciphertextText, extra] = value.split(":");
  if (version !== "v1" || !ivText || !tagText || !ciphertextText || extra !== undefined) {
    throw new Error("Stored marketing credential has an unsupported format");
  }
  const decipher = createDecipheriv("aes-256-gcm", deriveKey(keyMaterial), Buffer.from(ivText, "base64url"));
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertextText, "base64url")), decipher.final()]).toString("utf8");
}
