/**
 * Company integration (Baghdad Future AI HQ) — shared contract, see COMPANY_INTEGRATION.md.
 *
 * Keys: COMPANY_API_KEYS = "keyId:sha256hex:scope|scope;keyId2:…". Only hashes live here;
 * the plain tokens ("bfai_<appId>_<random>") are held by the company.
 */
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export const COMPANY_SCOPES = [
  "status:read",
  "stats:read",
  "finance:read",
  "revenue:read",
  "subscriptions:read",
  "ops:read",
  "support:read",
  "support:write",
  "sales:read",
] as const;
export type CompanyScope = (typeof COMPANY_SCOPES)[number];

export interface CompanyKey {
  keyId: string;
  hash: Buffer;
  scopes: ReadonlySet<string>;
}

const RATE_LIMIT_PER_MINUTE = 60;
const MAX_PAGE = 100;
const SHA256_HEX = /^[0-9a-f]{64}$/;

export function companyOk<T>(data: T, status = 200) {
  return Response.json({ ok: true, data }, { status, headers: { "Cache-Control": "no-store" } });
}

export function companyError(status: number, code: string, message: string) {
  return Response.json(
    { ok: false, error: { code, message } },
    { status, headers: { "Cache-Control": "no-store" } }
  );
}

/** Malformed entries are skipped (and logged) so one typo can't open or break the API. */
export function parseCompanyKeys(raw: string | undefined): CompanyKey[] {
  if (!raw) return [];
  const keys: CompanyKey[] = [];
  for (const entry of raw.split(";").map((e) => e.trim()).filter(Boolean)) {
    // Scopes contain ":" themselves (status:read), so only the first two colons separate fields.
    const [keyId, hash, ...rest] = entry.split(":");
    const scopes = rest.join(":");
    if (!keyId || !hash || !SHA256_HEX.test(hash.toLowerCase())) {
      console.error("[company-api] ignoring malformed key entry", { keyId: keyId ?? "?" });
      continue;
    }
    keys.push({
      keyId,
      hash: Buffer.from(hash.toLowerCase(), "hex"),
      scopes: new Set((scopes ?? "").split("|").filter(Boolean)),
    });
  }
  return keys;
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** revenue:read is the totals-only alias of finance:read. */
function hasScope(scopes: ReadonlySet<string>, scope: CompanyScope): boolean {
  if (scopes.has(scope)) return true;
  return scope === "revenue:read" && scopes.has("finance:read");
}

const hits = new Map<string, { windowStart: number; count: number }>();

function rateLimited(keyId: string, now: number): boolean {
  const slot = hits.get(keyId);
  if (!slot || now - slot.windowStart >= 60_000) {
    hits.set(keyId, { windowStart: now, count: 1 });
    return false;
  }
  slot.count += 1;
  return slot.count > RATE_LIMIT_PER_MINUTE;
}

export type CompanyAuth = { keyId: string } | { response: Response };

/**
 * 401: no token or unknown token. 403: a token for another app, or a missing scope.
 * Every hash is compared, in constant time, so timing reveals nothing about which key matched.
 */
export function authenticateCompany(
  request: Request,
  scope: CompanyScope,
  env: { appId?: string; keys?: string } = {
    appId: process.env.COMPANY_APP_ID,
    keys: process.env.COMPANY_API_KEYS,
  },
  now = Date.now()
): CompanyAuth {
  const keys = parseCompanyKeys(env.keys);
  if (!env.appId || keys.length === 0) {
    return { response: companyError(503, "not_configured", "Company integration is not configured.") };
  }

  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return { response: companyError(401, "unauthorized", "Missing bearer token.") };

  const tokenApp = /^bfai_([a-z0-9-]+)_/.exec(token)?.[1];
  if (tokenApp && tokenApp !== env.appId) {
    return { response: companyError(403, "wrong_app", "This token belongs to another app.") };
  }

  const presented = Buffer.from(sha256Hex(token), "hex");
  let match: CompanyKey | undefined;
  for (const key of keys) {
    if (timingSafeEqual(presented, key.hash) && !match) match = key;
  }
  if (!match) return { response: companyError(401, "unauthorized", "Invalid token.") };
  if (!hasScope(match.scopes, scope)) {
    return { response: companyError(403, "forbidden", `Token lacks the ${scope} scope.`) };
  }
  if (rateLimited(match.keyId, now)) {
    return { response: companyError(429, "rate_limited", "Too many requests. Limit is 60 per minute.") };
  }

  console.info("[company-api] call", { keyId: match.keyId, scope, path: new URL(request.url).pathname });
  return { keyId: match.keyId };
}

export interface Period {
  from: Date;
  to: Date;
}

/** ?from=&to= as ISO dates; defaults to the last 30 days. Returns null when malformed. */
export function readPeriod(url: URL, now = new Date()): Period | null {
  const to = url.searchParams.get("to") ? new Date(url.searchParams.get("to")!) : now;
  const from = url.searchParams.get("from")
    ? new Date(url.searchParams.get("from")!)
    : new Date(to.getTime() - 30 * 86_400_000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) return null;
  return { from, to };
}

/** ?limit= (max 100) and ?cursor= (an opaque offset). */
export function readPage(url: URL): { limit: number; offset: number } {
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), MAX_PAGE);
  const offset = Math.max(Number(url.searchParams.get("cursor")) || 0, 0);
  return { limit, offset };
}

export function nextCursor(offset: number, limit: number, returned: number): string | null {
  return returned === limit ? String(offset + limit) : null;
}

/** "t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>" */
export function signWebhook(secret: string, body: string, unixSeconds: number): string {
  const v1 = createHmac("sha256", secret).update(`${unixSeconds}.${body}`).digest("hex");
  return `t=${unixSeconds},v1=${v1}`;
}

/** Sends one signed event to the company. Returns the HTTP status, or throws when not configured. */
export async function sendCompanyEvent(type: string, data: Record<string, unknown>) {
  const url = process.env.COMPANY_WEBHOOK_URL;
  const secret = process.env.COMPANY_WEBHOOK_SECRET;
  const app = process.env.COMPANY_APP_ID;
  if (!url || !secret || !app) throw new Error("webhook not configured");

  const id = randomUUID();
  const body = JSON.stringify({ id, type, app, occurredAt: new Date().toISOString(), data });
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-BFAI-Event": type,
      "X-BFAI-Delivery": id,
      "X-BFAI-Signature": signWebhook(secret, body, Math.floor(Date.now() / 1000)),
    },
    body,
    signal: AbortSignal.timeout(10_000),
  });
  return { deliveryId: id, status: res.status };
}
