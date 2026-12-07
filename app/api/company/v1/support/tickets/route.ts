import { companyRoute } from "@/lib/company/handler";

export const dynamic = "force-dynamic";

/** Clinic AI Pro has no platform support-ticket model yet; patient complaints are never exposed here. */
export const GET = companyRoute("support:read", async () => ({
  items: [],
  nextCursor: null,
  note: "Clinic AI Pro has no support-ticket model yet.",
}));
