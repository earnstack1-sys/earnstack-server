import type { RequestHandler } from "express";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { env } from "../config/env.js";
import { Business } from "../models/Business.js";
import { UserRole } from "../models/User.js";
import { ApiError } from "../utils/ApiError.js";

export const uploadBusinessLogo: RequestHandler = async (req, res) => {
  if (req.auth?.role !== UserRole.BUSINESS_ADMIN || !req.auth.userId) throw new ApiError(403, "Forbidden");
  if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) throw new ApiError(503, "Logo upload is not configured");
  const business = await Business.findOne().where("ownerId").equals(req.auth.userId);
  if (!business) throw new ApiError(404, "Business not found");

  const requestBody = Readable.toWeb(req) as ReadableStream<Uint8Array>;
  const webRequest = new Request("http://localhost/upload", {
    method: "POST",
    headers: { "content-type": req.header("content-type") ?? "" },
    body: requestBody,
    duplex: "half",
  } as RequestInit & { duplex: "half" });
  const form = await webRequest.formData();
  const file = form.get("logo");
  if (!(file instanceof File)) throw new ApiError(400, "No logo file provided");
  if (!file.type.startsWith("image/")) throw new ApiError(400, "File must be an image");
  if (file.size > 5 * 1024 * 1024) throw new ApiError(400, "File size must be less than 5MB");

  const timestamp = Math.floor(Date.now() / 1000).toString();
  const publicId = `business-${business._id}`;
  const transformation = "c_limit,h_500,w_500/q_auto/f_webp";
  const params = `folder=business-logos&overwrite=true&public_id=${publicId}&timestamp=${timestamp}&transformation=${transformation}`;
  const signature = createHash("sha1").update(`${params}${env.CLOUDINARY_API_SECRET}`).digest("hex");
  const uploadData = new FormData();
  uploadData.append("file", new Blob([await file.arrayBuffer()], { type: file.type }), file.name);
  uploadData.append("api_key", env.CLOUDINARY_API_KEY);
  uploadData.append("timestamp", timestamp);
  uploadData.append("signature", signature);
  uploadData.append("folder", "business-logos");
  uploadData.append("public_id", publicId);
  uploadData.append("overwrite", "true");
  uploadData.append("transformation", transformation);
  const response = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(env.CLOUDINARY_CLOUD_NAME)}/image/upload`, { method: "POST", body: uploadData, signal: AbortSignal.timeout(30_000) });
  const result = await response.json().catch(() => ({})) as { secure_url?: string; error?: { message?: string } };
  if (!response.ok || !result.secure_url) throw new ApiError(502, result.error?.message ?? "Logo upload failed");
  business.logo = result.secure_url;
  await business.save();
  res.json({ logoUrl: result.secure_url, business });
};
