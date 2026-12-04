import { withApiLogging } from "@/lib/observability/logger";
import { NextResponse, type NextRequest } from "next/server";
import { getFarmessSession } from "@/lib/auth/session";
import { REGISTERED_WAREHOUSES } from "@/lib/logistics/registered-warehouse-list";
import { nearbyWarehouses } from "@/lib/logistics/registered-warehouses";
import { todayInIndia } from "@/lib/weather/district-weather";

export const dynamic = "force-dynamic";

/** Warehouses elsewhere in the state are capped; the count of the rest is returned. */
const ELSEWHERE_LIMIT = 60;

function text(params: URLSearchParams, key: string): string | null {
  const value = params.get(key)?.trim();
  return value && value.length <= 120 ? value : null;
}

/**
 * Warehouses registered with WDRA (the government regulator) in a district and
 * the rest of its state, from the dated copy Farmess keeps. Signed-in people
 * only, because the answer includes the contact number WDRA publishes for each.
 */
async function handleGET(request: NextRequest) {
  const session = await getFarmessSession();
  if (!session) {
    return NextResponse.json(
      { error: "Sign in to see registered warehouses and their contact details." },
      { status: 401 },
    );
  }

  const params = request.nextUrl.searchParams;
  const state = text(params, "state");
  if (!state) {
    return NextResponse.json({ error: "Choose a state." }, { status: 400 });
  }

  const found = nearbyWarehouses(
    REGISTERED_WAREHOUSES,
    { state, district: text(params, "district") },
    todayInIndia(),
  );
  return NextResponse.json(
    {
      ...found,
      elsewhere: found.elsewhere.slice(0, ELSEWHERE_LIMIT),
      elsewhereTotal: found.elsewhere.length,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export const GET = withApiLogging("/api/logistics/registered-storage", "GET", handleGET);
