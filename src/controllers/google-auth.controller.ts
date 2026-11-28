import { createHash, randomBytes } from "node:crypto";
import type { RequestHandler } from "express";
import { CodeChallengeMethod, OAuth2Client } from "google-auth-library";
import { z } from "zod";
import { corsOrigins, env } from "../config/env.js";
import { Business } from "../models/Business.js";
import { GoogleAuthFlow } from "../models/GoogleAuthFlow.js";
import { User, UserRole } from "../models/User.js";
import { verifyHuman } from "../services/turnstile.service.js";
import {
  issueSession,
  setRefreshCookie,
  toPublicUser,
} from "../services/token.service.js";

const flowLifetimeMs = 10 * 60_000;
const handoffLifetimeMs = 2 * 60_000;
const stateCookiePrefix = "earnstack_google_state_";
const mobileRedirect = "earnstack://auth/google";
const linkStartSchema = z.object({
  client: z.enum(["web", "mobile"]),
  returnTo: z.string().max(512).optional(),
});
const signInStartSchema = linkStartSchema.extend({
  action: z.enum(["signup", "signin"]),
  captchaToken: z.string().trim().min(1).max(2048).optional(),
});

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function stateCookieName(state: string): string {
  return `${stateCookiePrefix}${state.slice(0, 12)}`;
}

function bindWebBrowser(
  res: Parameters<RequestHandler>[1],
  state: string,
): void {
  res.cookie(stateCookieName(state), digest(state), {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/v1/auth/google/callback",
    maxAge: flowLifetimeMs,
  });
}

function clearWebBrowserBinding(
  res: Parameters<RequestHandler>[1],
  state: string,
): void {
  res.clearCookie(stateCookieName(state), {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/v1/auth/google/callback",
  });
}

function hasWebBrowserBinding(
  req: Parameters<RequestHandler>[0],
  state: string,
): boolean {
  const name = stateCookieName(state);
  const cookie = req
    .header("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  if (!cookie) return false;
  try {
    return decodeURIComponent(cookie.slice(name.length + 1)) === digest(state);
  } catch {
    return false;
  }
}

function googleClient(): { client: OAuth2Client; callbackUrl: string } {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_CALLBACK_URL } = env;
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_CALLBACK_URL) {
    throw new Error("Google sign-in is not configured.");
  }
  return {
    client: new OAuth2Client(
      GOOGLE_CLIENT_ID,
      GOOGLE_CLIENT_SECRET,
      GOOGLE_CALLBACK_URL,
    ),
    callbackUrl: GOOGLE_CALLBACK_URL,
  };
}

function validMobileReturnTo(value: string | undefined): string | undefined {
  if (!value || value.length > 512) return undefined;
  try {
    const url = new URL(value);
    if (
      url.protocol === "earnstack:" &&
      url.hostname === "auth" &&
      url.pathname === "/google"
    )
      return value;
    if (
      url.protocol === "exp:" &&
      /^((\d{1,3}\.){3}\d{1,3}|localhost)$/.test(url.hostname) &&
      url.pathname === "/--/auth/google"
    )
      return value;
  } catch {
    /* reject malformed app callback URLs */
  }
  return undefined;
}

async function createFlow(
  client: "web" | "mobile",
  mode: "sign_in" | "link",
  userId?: string,
  mobileReturnTo?: string,
): Promise<{ authorizationUrl: string; state: string }> {
  const { client: oauth, callbackUrl } = googleClient();
  const state = randomBytes(32).toString("base64url");
  const nonce = randomBytes(32).toString("base64url");
  const { codeVerifier, codeChallenge } =
    await oauth.generateCodeVerifierAsync();
  await GoogleAuthFlow.create({
    stateHash: digest(state),
    nonce,
    codeVerifier,
    client,
    mode,
    returnTo:
      client === "mobile"
        ? (validMobileReturnTo(mobileReturnTo) ?? mobileRedirect)
        : undefined,
    userId: userId || undefined,
    expiresAt: new Date(Date.now() + flowLifetimeMs),
  });
  const authorizationUrl = oauth.generateAuthUrl({
    response_type: "code",
    redirect_uri: callbackUrl,
    scope: ["openid", "email", "profile"],
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: CodeChallengeMethod.S256,
    prompt: "select_account",
  });
  return { authorizationUrl, state };
}

function callbackUrl(
  client: "web" | "mobile",
  params: Record<string, string>,
  mobileReturnTo?: string,
): string {
  const url =
    client === "mobile"
      ? new URL(validMobileReturnTo(mobileReturnTo) ?? mobileRedirect)
      : new URL("/auth/google/callback", env.CLIENT_APP_URL);
  if (client === "web" && params.ticket) {
    url.hash = new URLSearchParams({ ticket: params.ticket }).toString();
    for (const [key, value] of Object.entries(params))
      if (key !== "ticket") url.searchParams.set(key, value);
  } else {
    for (const [key, value] of Object.entries(params))
      url.searchParams.set(key, value);
  }
  return url.toString();
}

function setupError(res: Parameters<RequestHandler>[1]): void {
  res
    .status(503)
    .json({
      error: {
        code: "GOOGLE_AUTH_NOT_CONFIGURED",
        message:
          "Google sign-in is not available yet. Please use email and password.",
      },
    });
}

export const startGoogleSignIn: RequestHandler = async (req, res) => {
  const parsed = signInStartSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: "Complete the human verification before continuing." });
    return;
  }
  await verifyHuman(req, parsed.data.captchaToken, parsed.data.action);
  const { client, returnTo } = parsed.data;
  if (client === "mobile" && !validMobileReturnTo(returnTo)) {
    res.status(400).json({ message: "Invalid app sign-in callback." });
    return;
  }
  try {
    const flow = await createFlow(client, "sign_in", undefined, returnTo);
    if (client === "web") bindWebBrowser(res, flow.state);
    res.json({ authorizationUrl: flow.authorizationUrl });
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "Google sign-in is not configured."
    ) {
      setupError(res);
      return;
    }
    res.status(503).json({
      error: {
        code: "GOOGLE_AUTH_UNAVAILABLE",
        message: "Google sign-in could not be completed. Please try again shortly.",
      },
    });
  }
};

export const startGoogleLink: RequestHandler = async (req, res) => {
  const parsed = linkStartSchema.safeParse(req.body);
  if (!parsed.success || !req.auth?.userId) {
    res
      .status(400)
      .json({
        error: {
          code: "INVALID_REQUEST",
          message: "Could not start account linking.",
        },
      });
    return;
  }
  try {
    if (
      parsed.data.client === "mobile" &&
      !validMobileReturnTo(parsed.data.returnTo)
    ) {
      res
        .status(400)
        .json({
          error: {
            code: "INVALID_REQUEST",
            message: "Could not start account linking.",
          },
        });
      return;
    }
    const flow = await createFlow(
      parsed.data.client,
      "link",
      req.auth.userId,
      parsed.data.returnTo,
    );
    if (parsed.data.client === "web") bindWebBrowser(res, flow.state);
    res.json({ authorizationUrl: flow.authorizationUrl });
  } catch {
    setupError(res);
  }
};

function callbackFailure(
  client: "web" | "mobile",
  error: string,
  mobileReturnTo?: string,
): string {
  const safeError = [
    "cancelled",
    "link_required",
    "account_unavailable",
    "already_linked",
    "invalid_response",
    "unavailable",
  ].includes(error)
    ? error
    : "unavailable";
  return callbackUrl(client, { error: safeError }, mobileReturnTo);
}

export const googleCallback: RequestHandler = async (req, res) => {
  const state = typeof req.query.state === "string" ? req.query.state : "";
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const providerError =
    typeof req.query.error === "string" ? req.query.error : "";
  if (!state) {
    res.redirect(302, callbackFailure("web", "invalid_response"));
    return;
  }

  const flow = await GoogleAuthFlow.findOne()
    .where("stateHash")
    .equals(digest(state))
    .where("stateUsedAt")
    .exists(false)
    .where("expiresAt")
    .gt(new Date() as unknown as number)
    .select("+codeVerifier");
  if (!flow) {
    res.redirect(302, callbackFailure("web", "invalid_response"));
    return;
  }
  if (flow.client === "web" && !hasWebBrowserBinding(req, state)) {
    res.redirect(
      302,
      callbackFailure(flow.client, "invalid_response", flow.returnTo),
    );
    return;
  }
  if (flow.client === "web") clearWebBrowserBinding(res, state);
  const consumed = await GoogleAuthFlow.updateOne(
    { _id: flow._id, stateUsedAt: { $exists: false } },
    { $set: { stateUsedAt: new Date() } },
  );
  if (consumed.modifiedCount !== 1) {
    res.redirect(302, callbackFailure("web", "invalid_response"));
    return;
  }
  if (providerError || !code) {
    res.redirect(302, callbackFailure(flow.client, "cancelled", flow.returnTo));
    return;
  }

  try {
    const { client: oauth, callbackUrl: redirectUri } = googleClient();
    const { tokens } = await oauth.getToken({
      code,
      codeVerifier: flow.codeVerifier,
      redirect_uri: redirectUri,
    });
    if (!tokens.id_token || !env.GOOGLE_CLIENT_ID)
      throw new Error("Missing Google identity token");
    const ticket = await oauth.verifyIdToken({
      idToken: tokens.id_token,
      audience: env.GOOGLE_CLIENT_ID,
    });
    const identity = ticket.getPayload();
    if (
      !identity?.sub ||
      !identity.email ||
      identity.email_verified !== true ||
      identity.nonce !== flow.nonce
    ) {
      res.redirect(302, callbackFailure(flow.client, "invalid_response"));
      return;
    }

    if (flow.mode === "link") {
      const user = flow.userId
        ? await User.findOne().where("_id").equals(flow.userId)
        : null;
      if (
        !user ||
        user.status !== "active" ||
        user.email?.toLowerCase() !== identity.email.toLowerCase()
      ) {
        res.redirect(302, callbackFailure(flow.client, "invalid_response"));
        return;
      }
      const owner = await User.findOne()
        .where("googleSubject")
        .equals(identity.sub)
        .select("_id");
      if (owner && owner._id.toString() !== user._id.toString()) {
        res.redirect(302, callbackFailure(flow.client, "already_linked"));
        return;
      }
      if (user.googleSubject && user.googleSubject !== identity.sub) {
        res.redirect(302, callbackFailure(flow.client, "already_linked"));
        return;
      }
      user.googleSubject = identity.sub;
      if (!user.profilePicture && identity.picture)
        user.profilePicture = identity.picture;
      user.isVerified = true;
      await user.save();
      res.redirect(
        302,
        callbackUrl(flow.client, { linked: "success" }, flow.returnTo),
      );
      return;
    }

    let user = await User.findOne().where("googleSubject").equals(identity.sub);
    if (!user) {
      const existing = await User.findOne()
        .where("email")
        .equals(identity.email.toLowerCase());
      if (existing) {
        res.redirect(302, callbackFailure(flow.client, "link_required"));
        return;
      }
      user = await User.create({
        name:
          identity.name?.trim() ||
          identity.given_name?.trim() ||
          identity.email.split("@")[0] ||
          "EarnStack user",
        email: identity.email.toLowerCase(),
        googleSubject: identity.sub,
        profilePicture: identity.picture,
        role: UserRole.BUSINESS_ADMIN,
        isVerified: true,
        status: "active",
      });
    }
    if (user.status === "blocked" || user.status === "inactive") {
      res.redirect(302, callbackFailure(flow.client, "account_unavailable"));
      return;
    }
    if (user.businessId) {
      const business = await Business.findOne()
        .where("_id")
        .equals(user.businessId)
        .select("adminSuspendedAt");
      if (business?.adminSuspendedAt) {
        res.redirect(302, callbackFailure(flow.client, "account_unavailable"));
        return;
      }
    } else if (user.role === UserRole.BUSINESS_ADMIN) {
      const business = await Business.findOne()
        .where("ownerId")
        .equals(user._id)
        .select("_id adminSuspendedAt");
      if (business?.adminSuspendedAt) {
        res.redirect(302, callbackFailure(flow.client, "account_unavailable"));
        return;
      }
      if (business) {
        user.businessId = business._id;
        await user.save();
      }
    }

    const handoffTicket = randomBytes(32).toString("base64url");
    flow.handoffUserId = user._id;
    flow.ticketHash = digest(handoffTicket);
    flow.expiresAt = new Date(Date.now() + handoffLifetimeMs);
    await flow.save();
    res.redirect(
      302,
      callbackUrl(flow.client, { ticket: handoffTicket }, flow.returnTo),
    );
  } catch {
    res.redirect(
      302,
      callbackFailure(flow.client, "unavailable", flow.returnTo),
    );
  }
};

export const exchangeGoogleHandoff: RequestHandler = async (req, res) => {
  const ticket = typeof req.body?.ticket === "string" ? req.body.ticket : "";
  if (!ticket || ticket.length > 128) {
    res
      .status(400)
      .json({
        error: {
          code: "INVALID_GOOGLE_HANDOFF",
          message: "Google sign-in could not be completed. Please try again.",
        },
      });
    return;
  }
  const flow = await GoogleAuthFlow.findOne()
    .where("ticketHash")
    .equals(digest(ticket))
    .where("mode")
    .equals("sign_in")
    .where("ticketUsedAt")
    .exists(false)
    .where("expiresAt")
    .gt(new Date() as unknown as number)
    .select("handoffUserId");
  if (!flow) {
    res
      .status(401)
      .json({
        error: {
          code: "GOOGLE_SIGN_IN_FAILED",
          message: "Google sign-in could not be completed. Please try again.",
        },
      });
    return;
  }
  const consumed = await GoogleAuthFlow.updateOne(
    { _id: flow._id, ticketUsedAt: { $exists: false } },
    { $set: { ticketUsedAt: new Date() } },
  );
  const user =
    consumed.modifiedCount === 1 && flow.handoffUserId
      ? await User.findOne().where("_id").equals(flow.handoffUserId)
      : null;
  if (!user || user.status === "blocked" || user.status === "inactive") {
    res
      .status(401)
      .json({
        error: {
          code: "GOOGLE_SIGN_IN_FAILED",
          message: "Google sign-in could not be completed. Please try again.",
        },
      });
    return;
  }
  const session = await issueSession(user);
  setRefreshCookie(res, session.refreshToken);
  const mobile = req.header("x-client-type") === "mobile";
  const { refreshToken, ...webSession } = session;
  res.json(mobile ? { ...webSession, refreshToken } : webSession);
};
