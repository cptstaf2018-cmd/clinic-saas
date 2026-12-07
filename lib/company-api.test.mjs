// Run with: node --test lib/company-api.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { authenticateCompany, parseCompanyKeys, readPage, readPeriod, sha256Hex, signWebhook } from "./company-api.ts";
import { suppress } from "./company/suppress.ts";

const TOKEN = "bfai_clinic_" + "a".repeat(43);
const OTHER = "bfai_clinic_" + "b".repeat(43);
const env = {
  appId: "clinic",
  keys: `cto:${sha256Hex(TOKEN)}:status:read|ops:read;cfo:${sha256Hex(OTHER)}:finance:read`,
};
const req = (token) =>
  new Request("https://x.test/api/company/v1/status", { headers: token ? { authorization: `Bearer ${token}` } : {} });
const statusOf = (r) => ("response" in r ? r.response.status : 200);

test("accepts a known token that has the scope", () => {
  assert.deepEqual(authenticateCompany(req(TOKEN), "status:read", env, 1), { keyId: "cto" });
});
test("401 without a token or with an unknown one", () => {
  assert.equal(statusOf(authenticateCompany(req(), "status:read", env)), 401);
  assert.equal(statusOf(authenticateCompany(req("bfai_clinic_" + "z".repeat(43)), "status:read", env)), 401);
});
test("403 for another app's token or a missing scope", () => {
  assert.equal(statusOf(authenticateCompany(req("bfai_masar_" + "a".repeat(43)), "status:read", env)), 403);
  assert.equal(statusOf(authenticateCompany(req(TOKEN), "finance:read", env)), 403);
});
test("finance:read covers revenue:read", () => {
  assert.deepEqual(authenticateCompany(req(OTHER), "revenue:read", env, 2), { keyId: "cfo" });
});
test("503 when no keys are configured", () => {
  assert.equal(statusOf(authenticateCompany(req(TOKEN), "status:read", { appId: "clinic", keys: "" })), 503);
});
test("rate-limits after 60 calls a minute per key", () => {
  const e = { appId: "clinic", keys: `rl:${sha256Hex(TOKEN)}:stats:read` };
  for (let i = 0; i < 60; i++) authenticateCompany(req(TOKEN), "stats:read", e, 10_000_000);
  assert.equal(statusOf(authenticateCompany(req(TOKEN), "stats:read", e, 10_000_001)), 429);
  assert.deepEqual(authenticateCompany(req(TOKEN), "stats:read", e, 10_070_000), { keyId: "rl" });
});
test("parseCompanyKeys skips malformed entries and keeps colon scopes", () => {
  const keys = parseCompanyKeys(`bad:nothex:x;ok:${sha256Hex("t")}:a:read|b`);
  assert.deepEqual(keys.map((k) => k.keyId), ["ok"]);
  assert.deepEqual([...keys[0].scopes], ["a:read", "b"]);
});
test("readPeriod defaults to 30 days and rejects from > to; readPage caps at 100", () => {
  const now = new Date("2026-12-07T00:00:00Z");
  assert.deepEqual(readPeriod(new URL("https://x/s"), now).from, new Date("2026-11-07T00:00:00Z"));
  assert.equal(readPeriod(new URL("https://x/s?from=2026-12-01&to=2026-11-01")), null);
  assert.deepEqual(readPage(new URL("https://x/s?limit=500&cursor=20")), { limit: 100, offset: 20 });
});
test("signWebhook signs t.body with HMAC-SHA256", () => {
  assert.equal(signWebhook("s", "{}", 5), `t=5,v1=${createHmac("sha256", "s").update("5.{}").digest("hex")}`);
});
test("counts between 1 and 4 are suppressed, 0 and 5+ are kept", () => {
  assert.equal(suppress(0), 0);
  assert.equal(suppress(1), "<5");
  assert.equal(suppress(4), "<5");
  assert.equal(suppress(5), 5);
});
