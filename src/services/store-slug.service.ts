import { Store } from "../models/Store.js";
import { ApiError } from "../utils/ApiError.js";

export const RESERVED_STORE_SLUGS = new Set([
  "www", "api", "admin", "dashboard", "auth", "support", "help", "mail",
  "static", "assets", "store", "stores", "login", "signup", "about", "contact",
  "privacy", "terms", "pricing", "features", "blog", "docs",
]);

export function slugFromBusinessName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 -]/g, "")
    .trim()
    .replace(/[\s-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/g, "");
}

export function validateStoreSlug(value: string): string {
  const slug = value.trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(slug))
    throw new ApiError(400, "Store URL must be a valid lowercase URL slug", "INVALID_STORE_SLUG");
  if (RESERVED_STORE_SLUGS.has(slug))
    throw new ApiError(409, "That store URL is reserved by EarnStack", "RESERVED_STORE_SLUG");
  return slug;
}

export async function availableStoreSlug(name: string): Promise<{ slug: string; changed: boolean }> {
  const base = slugFromBusinessName(name);
  if (!base || RESERVED_STORE_SLUGS.has(base))
    throw new ApiError(409, "Your business name needs a custom store URL slug", "STORE_SLUG_REQUIRED");
  for (let suffix = 1; suffix <= 1000; suffix += 1) {
    const tail = suffix === 1 ? "" : `-${suffix}`;
    const candidate = `${base.slice(0, 63 - tail.length).replace(/-+$/g, "")}${tail}`;
    const exists = await Store.exists({ $or: [{ slug: candidate }, { previousSlugs: candidate }] });
    if (!exists) return { slug: candidate, changed: suffix > 1 };
  }
  throw new ApiError(409, "Could not reserve a unique store URL. Choose a custom slug.", "STORE_SLUG_EXHAUSTED");
}

