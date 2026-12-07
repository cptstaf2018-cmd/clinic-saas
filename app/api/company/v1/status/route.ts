import { companyRoute } from "@/lib/company/handler";
import { companyStatus } from "@/lib/company/service";

export const dynamic = "force-dynamic";
export const GET = companyRoute("status:read", () => companyStatus());
