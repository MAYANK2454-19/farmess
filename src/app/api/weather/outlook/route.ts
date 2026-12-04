import { NextRequest, NextResponse } from "next/server";
import {
  canonicalDistrict,
  canonicalState,
  districtForSourceName,
  districtsForState,
} from "@/lib/location/india";
import { withApiLogging } from "@/lib/observability/logger";
import { createClient } from "@/lib/supabase/server";
import {
  loadDistrictOutlook,
  todayInIndia,
  weatherIsEnabled,
} from "@/lib/weather/district-weather";
import { summariseOutlook } from "@/lib/weather/outlook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ATTRIBUTION_URL = "https://open-meteo.com/";

function text(params: URLSearchParams, name: string): string {
  return (params.get(name) ?? "").trim().slice(0, 120);
}

/**
 * The weather of the coming week for one district: rain, the chance of rain,
 * temperatures and a word for the sky, from the Open-Meteo forecast for the
 * district centre. Open to everyone, like the mandi prices beside it.
 *
 * Only districts on Farmess's own list are looked up, so the address cannot
 * be used to send arbitrary searches to the map service.
 */
async function handleGET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const state = canonicalState(text(params, "state"));
  const typed = text(params, "district");
  if (!state || !typed) {
    return NextResponse.json({ error: "Choose a state and a district." }, { status: 400 });
  }
  const listed = districtsForState(state);
  const usual = canonicalDistrict(state, typed);
  // Mandi reports write some districts their own way ("Munghair" for Munger).
  const district =
    usual && listed.includes(usual) ? usual : (districtForSourceName(state, typed) ?? null);
  if (!district || !listed.includes(district)) {
    return NextResponse.json(
      { status: "unknown_district", outlook: null },
      { status: 404, headers: { "Cache-Control": "private, max-age=600" } },
    );
  }
  if (!weatherIsEnabled()) {
    return NextResponse.json(
      { status: "weather_disabled", outlook: null },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const supabase = await createClient();
  const rows = await loadDistrictOutlook(supabase, state, district);
  const outlook = rows ? summariseOutlook(rows, todayInIndia(), district) : null;
  return NextResponse.json(
    {
      status: outlook ? "available" : "unavailable",
      state,
      district,
      outlook,
      attributionUrl: ATTRIBUTION_URL,
      forecastUse:
        "A forecast for the district centre, for planning. Not a guarantee for one field.",
    },
    // The forecast changes a few times a day; a browser may keep it for a quarter of an hour.
    { headers: { "Cache-Control": outlook ? "private, max-age=900" : "private, no-store" } },
  );
}

export const GET = withApiLogging("/api/weather/outlook", "GET", handleGET);
