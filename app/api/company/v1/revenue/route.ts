import { readPeriod } from "@/lib/company-api";
import { badRequest, companyRoute } from "@/lib/company/handler";
import { companyRevenue } from "@/lib/company/service";

export const dynamic = "force-dynamic";
export const GET = companyRoute("revenue:read", async (url) => {
  const period = readPeriod(url);
  return period ? companyRevenue(period) : badRequest("from/to must be ISO dates with from <= to.");
});
