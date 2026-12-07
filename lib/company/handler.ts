import { authenticateCompany, companyError, companyOk, type CompanyScope } from "@/lib/company-api";

/** Auth + scope check, then a read-only query. Database details never reach the caller. */
export function companyRoute(scope: CompanyScope, run: (url: URL) => Promise<unknown>) {
  return async function handler(request: Request) {
    const auth = authenticateCompany(request, scope);
    if ("response" in auth) return auth.response;
    try {
      const data = await run(new URL(request.url));
      return data instanceof Response ? data : companyOk(data);
    } catch (err) {
      console.error("[company-api] query failed", { keyId: auth.keyId, err });
      return companyError(500, "internal", "The request could not be completed.");
    }
  };
}

export function badRequest(message: string) {
  return companyError(400, "bad_request", message);
}

/** ?since= as an ISO date; defaults to 7 days ago. */
export function readSince(url: URL): Date | null {
  const raw = url.searchParams.get("since");
  const d = raw ? new Date(raw) : new Date(Date.now() - 7 * 86_400_000);
  return Number.isNaN(d.getTime()) ? null : d;
}
