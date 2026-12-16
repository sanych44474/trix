import { withinLimit } from "../adapters/rateLimit/limits";
import { getUser } from "../adapters/d1/v2Users";
import {
  accountIdForEmail, accountIdForGoogleSubject, attachGoogleIdentity, claimGoogleChallenge, claimTelegramChallenge,
  createGoogleAccount, deleteExpiredGoogleChallenges, deleteExpiredTelegramChallenges, findOpenGoogleChallenge,
  findOpenTelegramChallenge, firstEmailOfAccount, insertGoogleChallenge, insertTelegramChallenge, telegramChallengeVerifiedAccount,
} from "../adapters/d1/v2Auth";
import { randomDigits, safeEqual, toHex } from "../domain/secrets";
import type { Env, Lang } from "../types";
import { createSession, sessionDelivery } from "./appSessions";
import { miniAppIdentity } from "./auth";
import { readAuthJson } from "./authHttp";

const CHALLENGE_TTL_MS = 10 * 60_000;
const encoder = new TextEncoder();
type Jwk = JsonWebKey & { kid?: string; use?: string; alg?: string };
type GoogleClaims = { iss?: unknown; aud?: unknown; azp?: unknown; exp?: unknown; iat?: unknown; nonce?: unknown; sub?: unknown; email?: unknown; email_verified?: unknown };
let cachedGoogleKeys: { keys: Jwk[]; expiresAt: number } | null = null;

function json(data: unknown, status = 200, headers?: HeadersInit): Response {
  const out = new Headers(headers);
  out.set("content-type", "application/json; charset=utf-8");
  out.set("cache-control", "no-store");
  return Response.json({ data }, { status, headers: out });
}

function failure(code: string, message: string, status: number): Response {
  return Response.json({ error: { code, message } }, { status, headers: { "cache-control": "no-store" } });
}

function sameOrigin(req: Request, url: URL): boolean {
  const origin = req.headers.get("origin");
  return !origin || origin === url.origin;
}

function randomHex(bytes: number): string {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)));
}

function lang(value: unknown): Lang {
  return value === "en" ? "en" : "uk";
}

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

async function sha256Hex(value: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));
}

async function getGoogleKeys(refresh = false): Promise<Jwk[]> {
  if (!refresh && cachedGoogleKeys && cachedGoogleKeys.expiresAt > Date.now()) return cachedGoogleKeys.keys;
  const response = await fetch("https://www.googleapis.com/oauth2/v3/certs", { signal: AbortSignal.timeout(5_000) });
  if (!response.ok) throw new Error("Google signing keys unavailable");
  const payload = await response.json() as { keys?: Jwk[] };
  if (!Array.isArray(payload.keys)) throw new Error("Google signing keys invalid");
  const maxAge = Number(response.headers.get("cache-control")?.match(/max-age=(\d+)/i)?.[1] ?? 300);
  cachedGoogleKeys = { keys: payload.keys, expiresAt: Date.now() + Math.max(60, Math.min(maxAge, 3600)) * 1000 };
  return payload.keys;
}

function decodeBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const decoded = atob(base64);
  return Uint8Array.from(decoded, (character) => character.charCodeAt(0));
}

function decodeJsonPart(value: string): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value))) as Record<string, unknown>;
}

async function verifyGoogleToken(token: string, clientId: string): Promise<GoogleClaims | null> {
  if (token.length > 12_000) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  let header: Record<string, unknown>;
  let claims: GoogleClaims;
  try {
    header = decodeJsonPart(parts[0]);
    claims = decodeJsonPart(parts[1]) as GoogleClaims;
  } catch { return null; }
  if (header.alg !== "RS256" || typeof header.kid !== "string") return null;

  let keys: Jwk[];
  try { keys = await getGoogleKeys(); } catch { return null; }
  let jwk = keys.find((key) => key.kid === header.kid && key.use !== "enc");
  if (!jwk) {
    try { jwk = (await getGoogleKeys(true)).find((key) => key.kid === header.kid && key.use !== "enc"); }
    catch { return null; }
  }
  if (!jwk) return null;

  try {
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, decodeBase64Url(parts[2]), encoder.encode(`${parts[0]}.${parts[1]}`));
    if (!valid) return null;
  } catch { return null; }

  const now = Math.floor(Date.now() / 1000);
  // `aud` is what binds the token to this server: Google only issues a token with our Web client ID
  // as audience to clients of the same Google Cloud project. `azp` is NOT checked against it: on
  // Android, Credential Manager tokens carry the Android client ID there, so that check rejected
  // every sign-in from the app.
  const audienceOk = claims.aud === clientId || (Array.isArray(claims.aud) && claims.aud.includes(clientId));
  if ((claims.iss !== "https://accounts.google.com" && claims.iss !== "accounts.google.com") || !audienceOk ||
      typeof claims.sub !== "string" || !claims.sub ||
      typeof claims.exp !== "number" || claims.exp <= now || typeof claims.iat !== "number" || claims.iat > now + 60 ||
      typeof claims.nonce !== "string") return null;
  return claims;
}

async function providersRoute(env: Env): Promise<Response> {
  const username = env.BOT_USERNAME?.replace(/^@/, "");
  // Same condition emailAuth.ts checks before it sends a code: the app hides email sign-in otherwise.
  // Resend's shared sender (onboarding@resend.dev) only delivers to the account owner, so email
  // sign-in is offered only once AUTH_EMAIL_FROM is an address on a domain verified in Resend.
  const sandboxSender = /@resend\.dev>?\s*$/i.test(env.AUTH_EMAIL_FROM ?? "");
  const emailAvailable = !!env.RESEND_API_KEY && !!env.AUTH_EMAIL_FROM && !sandboxSender && (env.AUTH_SECRET?.length ?? 0) >= 32;
  return json({ googleClientId: env.GOOGLE_CLIENT_ID ?? null, telegramAvailable: !!username && /^[A-Za-z0-9_]{5,32}$/.test(username), emailAvailable });
}

async function googleNonceRoute(req: Request, url: URL, env: Env): Promise<Response> {
  if (!sameOrigin(req, url)) return failure("origin_forbidden", "Request origin is not allowed", 403);
  if (!env.GOOGLE_CLIENT_ID) return failure("google_unavailable", "Google sign-in is not configured", 503);
  const ip = req.headers.get("cf-connecting-ip") ?? "unknown";
  if (!(await withinLimit(env, "auth", `google-start:${ip}`))) return failure("rate_limited", "Too many attempts. Try again later.", 429);
  const identity = await miniAppIdentity(req, url, env);
  const id = randomHex(16);
  const nonce = randomHex(32);
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + CHALLENGE_TTL_MS).toISOString();
  await deleteExpiredGoogleChallenges(env.DB, nowIso);
  await insertGoogleChallenge(env.DB, { id, nonceHash: await sha256Hex(nonce), linkAccountId: identity?.user._id ?? null, createdAt: nowIso, expiresAt });
  return json({ challengeId: id, nonce, clientId: env.GOOGLE_CLIENT_ID, expiresInSeconds: CHALLENGE_TTL_MS / 1000 });
}

async function googleVerifyRoute(req: Request, url: URL, env: Env): Promise<Response> {
  if (!sameOrigin(req, url)) return failure("origin_forbidden", "Request origin is not allowed", 403);
  if (!env.GOOGLE_CLIENT_ID) return failure("google_unavailable", "Google sign-in is not configured", 503);
  const payload = await readAuthJson(req);
  const challengeId = typeof payload?.challengeId === "string" && /^[0-9a-f]{32}$/.test(payload.challengeId) ? payload.challengeId : "";
  const token = typeof payload?.idToken === "string" ? payload.idToken : "";
  if (!challengeId || !token) return failure("invalid_google_token", "The Google sign-in response is invalid", 400);
  const ip = req.headers.get("cf-connecting-ip") ?? "unknown";
  if (!(await withinLimit(env, "auth", `google-verify:${ip}`))) return failure("rate_limited", "Too many attempts. Try again later.", 429);

  const now = new Date().toISOString();
  const challenge = await findOpenGoogleChallenge(env.DB, challengeId, now);
  if (!challenge) return failure("invalid_google_challenge", "This sign-in request expired. Try again.", 401);
  const claims = await verifyGoogleToken(token, env.GOOGLE_CLIENT_ID);
  if (!claims || !safeEqual(challenge.nonceHash, await sha256Hex(String(claims.nonce)))) {
    return failure("invalid_google_token", "Google could not verify this sign-in. Try again.", 401);
  }

  if (!(await claimGoogleChallenge(env.DB, challengeId, now))) return failure("invalid_google_challenge", "This sign-in request was already used. Try again.", 401);

  const subject = claims.sub as string;
  const email = claims.email_verified === true ? normalizeEmail(claims.email) : null;
  const identity = await accountIdForGoogleSubject(env.DB, subject);
  let accountId: number;
  if (identity !== null) {
    if (challenge.linkAccountId !== null && challenge.linkAccountId !== identity) return failure("identity_in_use", "This Google account is already connected to another TRIX account.", 409);
    accountId = identity;
  } else if (challenge.linkAccountId !== null) {
    accountId = challenge.linkAccountId;
    if (!(await attachGoogleIdentity(env.DB, subject, email, accountId, now))) return failure("identity_in_use", "This Google account or email is already connected elsewhere.", 409);
  } else {
    const emailMapping = email ? await accountIdForEmail(env.DB, email) : null;
    accountId = emailMapping ?? await createGoogleAccount(env.DB, subject, email, now, lang(payload?.lang));
    if (!(await attachGoogleIdentity(env.DB, subject, email, accountId, now))) return failure("identity_in_use", "This Google account is already connected elsewhere.", 409);
  }

  const account = await getUser(env.DB, accountId);
  if (!account || account.blocked) return failure("account_unavailable", "This account is unavailable", 403);
  const delivery = sessionDelivery(req, await createSession(env.DB, accountId, "google"));
  return json({ authenticated: true, accountId, method: "google", email, ...delivery.body }, 200, delivery.headers);
}

async function telegramStartRoute(req: Request, url: URL, env: Env): Promise<Response> {
  if (!sameOrigin(req, url)) return failure("origin_forbidden", "Request origin is not allowed", 403);
  const username = env.BOT_USERNAME?.replace(/^@/, "");
  if (!username || !/^[A-Za-z0-9_]{5,32}$/.test(username)) return failure("telegram_unavailable", "Telegram login is not configured", 503);
  const ip = req.headers.get("cf-connecting-ip") ?? "unknown";
  if (!(await withinLimit(env, "auth", `telegram-start:${ip}`))) return failure("rate_limited", "Too many attempts. Try again later.", 429);
  const now = new Date();
  const id = randomHex(16);
  // The ID is public because it appears in Telegram's deep link. A separate secret binds
  // completion to the browser tab that initiated sign-in and prevents login CSRF via shared links.
  const completionToken = randomHex(32);
  // Shown in the app and in the bot's prompt; the person compares them before tapping Confirm.
  const matchCode = randomDigits(4);
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + CHALLENGE_TTL_MS).toISOString();
  await deleteExpiredTelegramChallenges(env.DB, nowIso);
  await insertTelegramChallenge(env.DB, { id, completionHash: await sha256Hex(completionToken), matchCode, createdAt: nowIso, expiresAt });
  return json({ challengeId: id, completionToken, matchCode, telegramUrl: `https://t.me/${username}?start=login_${id}`, expiresInSeconds: CHALLENGE_TTL_MS / 1000 });
}

async function telegramStatusRoute(url: URL, env: Env): Promise<Response> {
  const id = url.searchParams.get("challengeId") ?? "";
  if (!/^[0-9a-f]{32}$/.test(id)) return failure("invalid_challenge", "The login request is invalid", 400);
  const now = new Date().toISOString();
  const challenge = await telegramChallengeVerifiedAccount(env.DB, id, now);
  return json({ verified: challenge?.verifiedAccountId !== null && challenge?.verifiedAccountId !== undefined, expired: !challenge });
}

async function telegramCompleteRoute(req: Request, url: URL, env: Env): Promise<Response> {
  if (!sameOrigin(req, url)) return failure("origin_forbidden", "Request origin is not allowed", 403);
  const payload = await readAuthJson(req);
  const id = typeof payload?.challengeId === "string" && /^[0-9a-f]{32}$/.test(payload.challengeId) ? payload.challengeId : "";
  const completionToken = typeof payload?.completionToken === "string" && /^[0-9a-f]{64}$/.test(payload.completionToken) ? payload.completionToken : "";
  if (!id || !completionToken) return failure("invalid_challenge", "The login request is invalid", 400);
  const ip = req.headers.get("cf-connecting-ip") ?? "unknown";
  if (!(await withinLimit(env, "auth", `telegram-complete:${ip}`))) return failure("rate_limited", "Too many attempts. Try again later.", 429);
  const now = new Date().toISOString();
  const challenge = await findOpenTelegramChallenge(env.DB, id, now);
  if (!challenge || !safeEqual(challenge.completionHash, await sha256Hex(completionToken))) {
    return failure("invalid_challenge", "This login request is invalid or expired. Start again.", 401);
  }
  if (!challenge?.verifiedAccountId) return failure("telegram_not_confirmed", "Confirm the login in Telegram, then try again.", 409);
  const account = await getUser(env.DB, challenge.verifiedAccountId);
  if (!account || account.blocked) return failure("account_unavailable", "This account is unavailable", 403);
  const consumed = await claimTelegramChallenge(env.DB, id, challenge.completionHash, now, challenge.verifiedAccountId);
  if (consumed === null) return failure("invalid_challenge", "This login request was already used. Start again.", 401);
  const delivery = sessionDelivery(req, await createSession(env.DB, consumed, "telegram"));
  const email = await firstEmailOfAccount(env.DB, consumed);
  return json({ authenticated: true, accountId: consumed, method: "telegram", email, ...delivery.body }, 200, delivery.headers);
}




export async function handleProviderAuth(req: Request, url: URL, env: Env): Promise<Response | null> {
  if (url.pathname === "/api/v2/auth/providers" && req.method === "GET") return providersRoute(env);
  if (url.pathname === "/api/v2/auth/google/nonce" && req.method === "POST") return googleNonceRoute(req, url, env);
  if (url.pathname === "/api/v2/auth/google/verify" && req.method === "POST") return googleVerifyRoute(req, url, env);
  if (url.pathname === "/api/v2/auth/telegram/start" && req.method === "POST") return telegramStartRoute(req, url, env);
  if (url.pathname === "/api/v2/auth/telegram/status" && req.method === "GET") return telegramStatusRoute(url, env);
  if (url.pathname === "/api/v2/auth/telegram/complete" && req.method === "POST") return telegramCompleteRoute(req, url, env);
  return null;
}
