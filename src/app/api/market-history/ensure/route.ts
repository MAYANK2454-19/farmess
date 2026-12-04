import { createHash } from "node:crypto";
import { after, NextResponse, type NextRequest } from "next/server";
import { prepareMarketHistory, type ImportActor } from "@/lib/market-data/auto-import-server";
import { withApiLogging } from "@/lib/observability/logger";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// The background fetch started here keeps running after the response is sent.
export const maxDuration = 300;

function field(body: Record<string, unknown>, key: string, max: number) {
  const value = body[key];
  if (value === undefined || value === null || value === "") return { value: null };
  if (typeof value !== "string" || value.trim().length > max) return { error: true as const };
  return { value: value.trim() || null };
}

/**
 * A visitor is told apart only by a one-way hash of their network address, kept
 * in this server's memory for a few minutes, to limit how many fetches one
 * visitor can start. The address itself is neither stored nor logged here.
 */
function visitorKey(request: NextRequest): string | null {
  const address = (request.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim();
  return address ? createHash("sha256").update(address).digest("hex").slice(0, 24) : null;
}

/**
 * "Make sure Farmess has this crop's prices for this area." Reports what is
 * already saved and, when something is missing or the last fetch is some hours
 * old, starts fetching from data.gov.in in the background. Safe to call
 * repeatedly: the database allows one fetch per crop and area at a time and
 * spaces out retries. Open to visitors of the public price page as well; what
 * a visitor may start is limited (see auto-import-server.ts).
 */
async function handlePOST(request: NextRequest) {
  if (request.headers.get("origin") !== request.nextUrl.origin) {
    return NextResponse.json({ error: "This request could not be verified." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Send the crop and area as JSON." }, { status: 400 });
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return NextResponse.json({ error: "Send the crop and area as JSON." }, { status: 400 });
  }
  const fields = body as Record<string, unknown>;
  if (Object.keys(fields).some((key) => !["crop", "state", "district"].includes(key))) {
    return NextResponse.json(
      { error: "The request contains unsupported fields." },
      { status: 400 },
    );
  }
  const crop = field(fields, "crop", 100);
  const state = field(fields, "state", 120);
  const district = field(fields, "district", 120);
  if ("error" in crop || "error" in state || "error" in district || !crop.value) {
    return NextResponse.json({ error: "Choose a crop, and a state or district." }, { status: 400 });
  }

  const supabase = await createClient();
  const { data } = await supabase.auth.getSession();
  const accessToken = data.session?.access_token ?? null;
  const actor: ImportActor = accessToken
    ? { kind: "member", accessToken }
    : { kind: "visitor", clientKey: visitorKey(request) };
  const prepared = await prepareMarketHistory(
    supabase,
    actor,
    { crop: crop.value, state: state.value, district: district.value },
    "search",
  );
  if (prepared.run) after(prepared.run);

  return NextResponse.json(prepared.status, { headers: { "Cache-Control": "private, no-store" } });
}

export const POST = withApiLogging("/api/market-history/ensure", "POST", handlePOST);
