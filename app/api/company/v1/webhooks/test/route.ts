import { authenticateCompany, companyError, companyOk, sendCompanyEvent } from "@/lib/company-api";

export const dynamic = "force-dynamic";

/** Sends one signed app.test event to the company, proving both directions work. */
export async function POST(request: Request) {
  const auth = authenticateCompany(request, "status:read");
  if ("response" in auth) return auth.response;
  try {
    return companyOk(await sendCompanyEvent("app.test", { requestedBy: auth.keyId }));
  } catch (err) {
    const notConfigured = err instanceof Error && err.message === "webhook not configured";
    console.error("[company-api] webhook test failed", { keyId: auth.keyId, err });
    return notConfigured
      ? companyError(503, "not_configured", "COMPANY_WEBHOOK_URL / COMPANY_WEBHOOK_SECRET are not set.")
      : companyError(502, "delivery_failed", "The company webhook could not be reached.");
  }
}
