import { after, NextRequest, NextResponse } from "next/server";
import { loadPriceIndex } from "@/lib/market-data/price-index-server";
import { withApiLogging } from "@/lib/observability/logger";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Placing a large state's districts on the map carries on after the answer is sent.
export const maxDuration = 180;

function text(params: URLSearchParams, name: string): string {
  return (params.get(name) ?? "").trim().slice(0, 120);
}

/**
 * The mandi price index: the latest reported price of one crop at every mandi
 * of a state, with the lowest, usual (modal) and highest price, nearest first
 * when a district is chosen. Read from data.gov.in as it is asked for and
 * filled in from saved reports. Open to everyone, like the price search.
 */
async function handleGET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const supabase = await createClient();
  const answer = await loadPriceIndex(
    supabase,
    {
      crop: text(params, "crop"),
      state: text(params, "state") || null,
      district: text(params, "district") || null,
    },
    (work) => after(work),
  );
  return NextResponse.json(answer, {
    headers: {
      // Prices change once a day; a page asking again within minutes may reuse the answer,
      // except while distances are still being worked out.
      "Cache-Control":
        answer.status === "ok" && !answer.distancesPending
          ? "private, max-age=300"
          : "private, no-store",
    },
  });
}

export const GET = withApiLogging("/api/market-index", "GET", handleGET);
