import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  canonicalDistrict,
  canonicalState,
  districtForSourceName,
  ogdCurrentDistrictNames,
  ogdStateName,
  sourceDistrictNames,
} from "@/lib/location/india";
import { getRoadRoutes } from "@/lib/logistics/road-routing";
import type { Database } from "@/lib/supabase/database.types";
import { createVisitorClient } from "@/lib/supabase/token-client";
import {
  findDistrictCentre,
  knownDistrictCentres,
  todayInIndia,
  type Centre,
} from "@/lib/weather/district-weather";
import { canonicalCommodity } from "./commodities";
import { normalizeOgdResponseWithDiagnostics, SOURCE_NAME } from "./normalize";
import { TtlCache } from "./ogd-cache";
import { fetchOgdHistory, OGD_HISTORY_RESOURCE_URL } from "./ogd-history";
import { searchOgdPrices } from "./ogd-provider";
import {
  buildPriceIndex,
  MAX_AGE_DAYS,
  straightLineKm,
  type IndexReport,
  type PriceIndexAnswer,
} from "./price-index";
import type { MarketPriceRecord } from "./types";

/*
 * Server side of the mandi price index (rules: price-index.ts).
 *
 * The index is read from data.gov.in when it is asked for, not only from what
 * Farmess has saved: one request for the newest reports of the crop in the
 * state from the daily history list, and one for today's list. So the page
 * shows what the source holds now, for a visitor as much as for a member, and
 * a crop or area nobody has looked up before still gets its prices. Saved
 * reports fill in mandis the two requests did not reach, and stand in when the
 * source cannot be read.
 *
 * Reading is cached for a quarter of an hour for each crop and state, and the
 * number of new readings a minute is capped, so the page cannot be used to
 * run Farmess into data.gov.in's limits.
 */

type Db = SupabaseClient<Database>;

const LIVE_TTL_MS = 15 * 60_000;
const FAILED_TTL_MS = 60_000;
/** Rows read from the history list for one crop and state: one request with a personal key. */
const LIVE_ROWS = 1_000;
const LIVE_DEADLINE_MS = 12_000;
/** New readings of the source this server instance starts in one minute, at most. */
const LIVE_READS_PER_MINUTE = 20;
const SAVED_PAGE = 1_000;
const SAVED_PAGES = 2;
/**
 * When only this many district centres are unknown they are looked up on the
 * map while the person waits (about a second each). More than that are looked
 * up after the answer is sent, and the page asks again for the distances.
 */
const INLINE_LOOKUPS = 3;
/** Districts whose lookup is already waiting in the background, so that none is queued twice. */
const lookupsQueued = new TtlCache<true>(2_000);
const LOOKUP_QUEUED_MS = 5 * 60_000;
/** The routing service is asked about this many districts at once: the nearest ones. */
const ROUTED_DISTRICTS = 45;

/** Road distances between district centres do not change: kept for a day. */
const roadCache = new TtlCache<number | null>(3_000);
const ROAD_TTL_MS = 24 * 60 * 60 * 1000;
const ROAD_FAILED_TTL_MS = 10 * 60 * 1000;

/**
 * Road distance in km from one district centre to others, from the routing
 * service when it is set up and answers; districts it has nothing for are left
 * out, and the index falls back to its own estimate for them.
 */
async function roadDistances(
  state: string,
  from: string,
  origin: Centre,
  centres: ReadonlyMap<string, Centre>,
): Promise<Map<string, number>> {
  const key = (to: string) => `${state}|${from}|${to}`.toLowerCase();
  const found = new Map<string, number>();
  const wanted: { id: string; latitude: number; longitude: number }[] = [];
  for (const [name, centre] of centres) {
    const cached = roadCache.get(key(name));
    if (typeof cached === "number") found.set(name, cached);
    else if (cached === undefined) wanted.push({ id: name, ...centre });
  }
  if (wanted.length === 0) return found;
  // Nearest first: when there are more districts than one request takes, the far ones keep the estimate.
  const nearest = wanted
    .map((place) => ({ place, line: straightLineKm(origin, place) }))
    .sort((a, b) => a.line - b.line)
    .slice(0, ROUTED_DISTRICTS)
    .map((item) => item.place);
  const result = await getRoadRoutes(origin, nearest).catch(() => null);
  if (!result || result.status === "not-configured") return found;
  for (const place of nearest) {
    const route = result.routes[place.id];
    const km = route ? route.distanceMeters / 1000 : null;
    roadCache.set(key(place.id), km, km === null ? ROAD_FAILED_TTL_MS : ROAD_TTL_MS);
    if (km !== null) found.set(place.id, km);
  }
  return found;
}

type Live = { reports: IndexReport[]; ok: boolean; retrievedAt: string };
const liveCache = new TtlCache<Live>(300);
const liveStarts: number[] = [];

function mayReadLive(now = Date.now()): boolean {
  while (liveStarts.length > 0 && liveStarts[0] < now - 60_000) liveStarts.shift();
  if (liveStarts.length >= LIVE_READS_PER_MINUTE) return false;
  liveStarts.push(now);
  return true;
}

const isoDaysBefore = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00.000Z`) - days * 86_400_000).toISOString().slice(0, 10);

const number = (value: string | null) => (value === null ? null : Number(value));

function toReports(records: readonly MarketPriceRecord[], source: IndexReport["source"]) {
  return records.map((record): IndexReport => ({
    market: record.market,
    district: record.district,
    variety: record.variety,
    date: record.observationDate,
    min: number(record.minPrice),
    max: number(record.maxPrice),
    modal: number(record.modalPrice),
    source,
  }));
}

/** The newest reports of the history list for one crop in a state (or one district of it). */
async function readHistory(
  apiKey: string,
  crop: string,
  sourceState: string,
  district: string | null,
  today: string,
): Promise<{ reports: IndexReport[]; ok: boolean }> {
  const result = await fetchOgdHistory({
    apiKey,
    commodity: crop,
    state: sourceState,
    ...(district ? { district } : {}),
    fromDate: isoDaysBefore(today, MAX_AGE_DAYS),
    maxRecords: LIVE_ROWS,
    deadline: Date.now() + LIVE_DEADLINE_MS,
    // Someone is looking at the page: answer from saved reports rather than wait out a slow-down.
    rateLimitWaitsMs: [],
  });
  const ok = result.stopReason !== "rate_limited" && result.stopReason !== "source_error";
  const { records } = normalizeOgdResponseWithDiagnostics(
    { records: result.records },
    new Date().toISOString(),
  );
  return { reports: toReports(records, "history"), ok };
}

/** What data.gov.in holds now for a crop in a state: the history list's newest rows and today's list. */
async function readLive(
  crop: string,
  state: string,
  sourceState: string,
  today: string,
): Promise<Live | null> {
  const apiKey = process.env.DATA_GOV_IN_API_KEY?.trim();
  if (!apiKey) return null;
  const key = `${crop}|${sourceState}`.toLowerCase();
  const cached = liveCache.get(key);
  if (cached) return cached;
  if (!mayReadLive()) return null;

  const [history, current] = await Promise.all([
    readHistory(apiKey, crop, sourceState, null, today).catch(() => ({
      reports: [] as IndexReport[],
      ok: false,
    })),
    searchOgdPrices({ commodity: crop, state, limit: 500, offset: 0 }).catch(() => null),
  ]);
  const todays =
    current && current.status !== "unavailable" ? toReports(current.records, "today") : [];
  const live: Live = {
    reports: [...todays, ...history.reports],
    ok: history.ok,
    retrievedAt: new Date().toISOString(),
  };
  liveCache.set(key, live, history.ok ? LIVE_TTL_MS : FAILED_TTL_MS);
  return live;
}

/** The chosen district on its own, for a state so large that its newest rows did not reach it. */
async function readLiveDistrict(
  crop: string,
  state: string,
  sourceState: string,
  district: string,
  today: string,
): Promise<IndexReport[]> {
  const apiKey = process.env.DATA_GOV_IN_API_KEY?.trim();
  if (!apiKey) return [];
  const key = `${crop}|${sourceState}|${district}`.toLowerCase();
  const cached = liveCache.get(key);
  if (cached) return cached.reports;
  if (!mayReadLive()) return [];
  const listed = ogdCurrentDistrictNames(state, district);
  const names = (listed.length > 0 ? [...listed] : [district]).slice(0, 2);
  const reports: IndexReport[] = [];
  let ok = true;
  for (const name of names) {
    const read = await readHistory(apiKey, crop, sourceState, name, today).catch(() => ({
      reports: [] as IndexReport[],
      ok: false,
    }));
    reports.push(...read.reports);
    ok = ok && read.ok;
  }
  liveCache.set(
    key,
    { reports, ok, retrievedAt: new Date().toISOString() },
    ok ? LIVE_TTL_MS : FAILED_TTL_MS,
  );
  return reports;
}

/** ilike is used as a case-insensitive equals, so pattern characters are removed. */
const exact = (value: string) => value.replace(/[%_*\\]/g, " ").trim();

/** Reports Farmess has saved for the crop in the state over the last month, newest first. */
async function readSaved(db: Db, crop: string, sourceState: string, since: string) {
  const reports: IndexReport[] = [];
  for (let page = 0; page < SAVED_PAGES; page += 1) {
    const { data, error } = await db
      .from("market_observations")
      .select(
        "market_name,district,variety,observation_date,min_price_paise_per_quintal,max_price_paise_per_quintal,modal_price_paise_per_quintal",
      )
      .ilike("crop", exact(crop))
      .ilike("state", exact(sourceState))
      .gte("observation_date", since)
      .order("observation_date", { ascending: false })
      .order("id", { ascending: false })
      .range(page * SAVED_PAGE, page * SAVED_PAGE + SAVED_PAGE - 1);
    if (error) break;
    const rupees = (paise: number | null) => (paise === null ? null : paise / 100);
    for (const row of data ?? []) {
      reports.push({
        market: row.market_name,
        district: row.district ?? "",
        variety: row.variety,
        date: row.observation_date,
        min: rupees(row.min_price_paise_per_quintal),
        max: rupees(row.max_price_paise_per_quintal),
        modal: rupees(row.modal_price_paise_per_quintal),
        source: "saved",
      });
    }
    if (!data || data.length < SAVED_PAGE) break;
  }
  return reports;
}

/**
 * The price index for one crop in a state, nearest first when a district is
 * chosen. `later` receives work that may finish after the answer is sent:
 * placing the remaining districts on the map, one a second.
 */
export async function loadPriceIndex(
  db: Db,
  input: { crop: string; state: string | null; district: string | null },
  later: (work: () => Promise<void>) => void,
): Promise<PriceIndexAnswer> {
  const crop = canonicalCommodity(input.crop).name;
  const state = input.state?.trim() ? canonicalState(input.state) : null;
  const district =
    state && input.district?.trim() ? canonicalDistrict(state, input.district) : null;
  const answer: PriceIndexAnswer = {
    status: "choose_crop",
    crop,
    state,
    district,
    retrievedAt: new Date().toISOString(),
    live: false,
    summary: null,
    mandis: [],
    olderMandis: 0,
    distancesFrom: null,
    distancesPending: false,
    sourceName: SOURCE_NAME,
    sourceUrl: OGD_HISTORY_RESOURCE_URL,
  };
  if (!crop) return answer;
  if (!state) return { ...answer, status: "choose_state" };

  const sourceState = ogdStateName(state);
  const today = todayInIndia();
  const [live, saved] = await Promise.all([
    readLive(crop, state, sourceState, today),
    readSaved(db, crop, sourceState, isoDaysBefore(today, MAX_AGE_DAYS)),
  ]);
  const reports = [...(live?.reports ?? []), ...saved];
  answer.live = Boolean(live?.ok);
  if (live?.ok) answer.retrievedAt = live.retrievedAt;

  // Which of the source's district names mean the chosen district.
  const namesIn = (list: readonly IndexReport[]) => [...new Set(list.map((r) => r.district))];
  let chosen = new Set(district ? sourceDistrictNames(state, district, namesIn(reports)) : []);
  if (district && chosen.size === 0 && live?.ok) {
    // A large state's newest rows may all be from other districts: ask for this one.
    reports.push(...(await readLiveDistrict(crop, state, sourceState, district, today)));
    chosen = new Set(sourceDistrictNames(state, district, namesIn(reports)));
  }

  // Distances are from the centre of the chosen district to each mandi's district.
  const districts = namesIn(reports).filter(Boolean);
  const origin = district ? await findDistrictCentre(db, state, district).catch(() => null) : null;
  const centres = new Map<string, Centre>();
  if (origin) {
    const others = districts.filter((name) => !chosen.has(name));
    const { known, missing } = await knownDistrictCentres(db, state, others);
    for (const [name, centre] of known) centres.set(name, centre);
    if (missing.length <= INLINE_LOOKUPS) {
      for (const name of missing) {
        const centre = await findDistrictCentre(db, state, name).catch(() => null);
        if (centre) centres.set(name, centre);
      }
    } else {
      answer.distancesPending = true;
      const queueKey = (name: string) => `${state}|${name}`.toLowerCase();
      const fresh = missing.filter((name) => !lookupsQueued.get(queueKey(name)));
      for (const name of fresh) lookupsQueued.set(queueKey(name), true, LOOKUP_QUEUED_MS);
      if (fresh.length > 0) {
        later(async () => {
          // The request's own database client is gone once the answer is sent.
          const background = createVisitorClient();
          for (const name of fresh) {
            await findDistrictCentre(background, state, name).catch(() => null);
          }
        });
      }
    }
  }

  const roads =
    origin && district && centres.size > 0
      ? await roadDistances(state, district, origin, centres)
      : new Map<string, number>();

  const index = buildPriceIndex(reports, {
    today,
    isChosenDistrict: (name) => chosen.has(name),
    origin,
    centreOf: (name) => centres.get(name) ?? null,
    roadKmOf: (name) => roads.get(name) ?? null,
  });
  return {
    ...answer,
    status: index.mandis.length > 0 ? "ok" : "no_reports",
    summary: index.summary,
    // The district under its usual name, for people; the source's own spelling stays alongside.
    mandis: index.mandis.map((mandi) => ({
      ...mandi,
      districtName: districtForSourceName(state, mandi.district) ?? mandi.district,
    })),
    olderMandis: index.olderMandis,
    distancesFrom: origin && district ? district : null,
  };
}
