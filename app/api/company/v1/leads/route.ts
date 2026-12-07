import { nextCursor, readPage } from "@/lib/company-api";
import { badRequest, companyRoute, readSince } from "@/lib/company/handler";
import { companyLeads } from "@/lib/company/service";

export const dynamic = "force-dynamic";
export const GET = companyRoute("sales:read", async (url) => {
  const since = readSince(url);
  if (!since) return badRequest("since must be an ISO date.");
  const { limit, offset } = readPage(url);
  const leads = await companyLeads(since, limit, offset);
  return { ...leads, nextCursor: nextCursor(offset, limit, leads.items.length) };
});
