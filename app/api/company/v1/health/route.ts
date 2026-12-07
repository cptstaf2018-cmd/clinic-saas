import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Public. No data and no database details: uptime only. */
export function GET() {
  return NextResponse.json(
    {
      ok: true,
      app: process.env.COMPANY_APP_ID ?? "clinic",
      version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null,
      time: new Date().toISOString(),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
