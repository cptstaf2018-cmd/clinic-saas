import { nextCursor, readPage } from "@/lib/company-api";
import { companyRoute } from "@/lib/company/handler";
import { companySubscriptions } from "@/lib/company/service";

export const dynamic = "force-dynamic";
export const GET = companyRoute("subscriptions:read", async (url) => {
  const { limit, offset } = readPage(url);
  const items = await companySubscriptions(url.searchParams.get("status"), limit, offset);
  return { items, nextCursor: nextCursor(offset, limit, items.length) };
});
