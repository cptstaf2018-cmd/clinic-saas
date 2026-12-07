import { readPage } from "@/lib/company-api";
import { badRequest, companyRoute, readSince } from "@/lib/company/handler";
import { companyIncidents } from "@/lib/company/service";

export const dynamic = "force-dynamic";
export const GET = companyRoute("ops:read", async (url) => {
  const since = readSince(url);
  return since ? companyIncidents(since, readPage(url).limit) : badRequest("since must be an ISO date.");
});
