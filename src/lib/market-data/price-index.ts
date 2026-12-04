import { mandiKey } from "./mandi-key.ts";

/**
 * The mandi price index: for one crop, the latest reported price at every
 * mandi of the state, nearest first, with the lowest, usual (modal) and
 * highest price of that day. It answers "where is this crop selling for what,
 * around me, right now" before anyone decides where to sell or buy.
 *
 * Everything here is arithmetic on reported prices; nothing is estimated
 * except the road distance, which is said to be approximate wherever shown.
 */

/** One reported price line: a variety of the crop at one mandi on one day. */
export type IndexReport = {
  market: string;
  /** The district as the source writes it. */
  district: string;
  variety: string | null;
  /** YYYY-MM-DD */
  date: string;
  /** Rupees per quintal. */
  min: number | null;
  max: number | null;
  modal: number | null;
  /** today: the current-day list; history: the daily history list; saved: Farmess's own copy. */
  source: "today" | "history" | "saved";
};

export type Coordinates = { latitude: number; longitude: number };

export type IndexMandi = {
  key: string;
  /** The mandi's name in its latest report. */
  market: string;
  district: string;
  /** Date of the latest report, and how many days before today that is. */
  date: string;
  ageDays: number;
  /** Lowest and highest price reported that day, across the varieties reported. */
  lowest: number;
  highest: number;
  /** The usual price that day; the average of the varieties' modal prices when there are several. */
  modal: number;
  varieties: string[];
  source: IndexReport["source"];
  /** True for a mandi in the district the person chose. */
  sameDistrict: boolean;
  /** Approximate road distance from the chosen district's centre; null when not known. */
  distanceKm: number | null;
  /** road: from a routing service; estimate: the straight line plus an allowance. */
  distanceKind: "road" | "estimate" | null;
  /** Modal price against the average of the recently reporting mandis, in percent; null when not compared. */
  versusAverage: number | null;
};

export type IndexSummary = {
  /** Mandis that reported within RECENT_DAYS of the newest report. */
  mandis: number;
  newestDate: string;
  lowest: number;
  highest: number;
  averageModal: number;
  /** The mandis with the highest and the lowest modal price among those. */
  highestModal: { market: string; district: string; modal: number };
  lowestModal: { market: string; district: string; modal: number };
};

export type PriceIndex = {
  mandis: IndexMandi[];
  summary: IndexSummary | null;
  /** Mandis left out because their latest report is older than MAX_AGE_DAYS. */
  olderMandis: number;
};

/** A mandi as the page lists it: with its district under the usual name as well. */
export type ListedMandi = IndexMandi & { districtName: string };

/** Answer of GET /api/market-index. */
export type PriceIndexAnswer = {
  status: "ok" | "choose_crop" | "choose_state" | "no_reports";
  crop: string;
  state: string | null;
  /** The chosen district, by its usual name; null when only a state was chosen. */
  district: string | null;
  /** When the prices were read. */
  retrievedAt: string;
  /** False when data.gov.in could not be read just now and only saved reports are shown. */
  live: boolean;
  summary: IndexSummary | null;
  mandis: ListedMandi[];
  olderMandis: number;
  /** The district distances are measured from; null when none was chosen or it could not be placed on the map. */
  distancesFrom: string | null;
  /** True while some mandis' districts are still being placed on the map. */
  distancesPending: boolean;
  sourceName: string;
  sourceUrl: string;
};

/** A mandi whose latest report is older than this is left off the list. */
export const MAX_AGE_DAYS = 30;
/** Mandis are compared with each other only when they reported within this many days of the newest report. */
export const RECENT_DAYS = 7;
/** Roads are longer than the straight line between two places; this is the usual allowance. */
export const ROAD_FACTOR = 1.3;

const MS_PER_DAY = 86_400_000;
const SOURCE_RANK: Record<IndexReport["source"], number> = { today: 3, history: 2, saved: 1 };

const clean = (value: string) => value.trim().replace(/\s+/g, " ");
const lower = (value: string) => clean(value).toLowerCase();

function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / MS_PER_DAY,
  );
}

const isPrice = (value: number | null): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

/** Straight-line distance between two points on the earth, in km. */
export function straightLineKm(a: Coordinates, b: Coordinates): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Approximate road distance: the straight line plus the usual allowance, to the nearest 5 km. */
export function roadDistanceKm(a: Coordinates, b: Coordinates): number {
  return Math.max(5, Math.round((straightLineKm(a, b) * ROAD_FACTOR) / 5) * 5);
}

export type IndexOptions = {
  /** YYYY-MM-DD */
  today: string;
  /** True for a source district name that means the district the person chose. */
  isChosenDistrict?: (district: string) => boolean;
  /** Centre of the chosen district; without it no distances are given. */
  origin?: Coordinates | null;
  /** Centre of a source district, when known. */
  centreOf?: (district: string) => Coordinates | null | undefined;
  /** Road distance in km from the origin to a source district's centre, when a routing service gave one. */
  roadKmOf?: (district: string) => number | null | undefined;
};

/** Distances are between district centres, so they are given to the nearest 5 km. */
const toNearestFive = (km: number) => Math.max(5, Math.round(km / 5) * 5);

/**
 * Build the index from reported price lines. A mandi's renamed listings are
 * joined (see mandi-key.ts) and only its latest day is used; when several
 * sources hold that day, today's list wins over the history list, which wins
 * over Farmess's saved copy.
 */
export function buildPriceIndex(
  reports: readonly IndexReport[],
  options: IndexOptions,
): PriceIndex {
  type Group = { key: string; latest: string; reports: IndexReport[] };
  const groups = new Map<string, Group>();
  for (const report of reports) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(report.date) || report.date > options.today) continue;
    if (!isPrice(report.modal) && !isPrice(report.min) && !isPrice(report.max)) continue;
    if (!clean(report.market) || !clean(report.district)) continue;
    const key = `${lower(report.district)}|${mandiKey(report.market, report.district)}`;
    const group = groups.get(key) ?? { key, latest: "", reports: [] };
    group.reports.push(report);
    if (report.date > group.latest) group.latest = report.date;
    groups.set(key, group);
  }

  const mandis: IndexMandi[] = [];
  let olderMandis = 0;
  for (const group of groups.values()) {
    const ageDays = daysBetween(group.latest, options.today);
    if (ageDays > MAX_AGE_DAYS) {
      olderMandis += 1;
      continue;
    }
    // One line per variety for the latest day, from the best source that has it.
    const byVariety = new Map<string, IndexReport>();
    for (const report of group.reports) {
      if (report.date !== group.latest) continue;
      const variety = lower(report.variety ?? "");
      const held = byVariety.get(variety);
      if (!held || SOURCE_RANK[report.source] > SOURCE_RANK[held.source]) {
        byVariety.set(variety, report);
      }
    }
    const lines = [...byVariety.values()];
    const modals = lines.map((line) => line.modal).filter(isPrice);
    const all = lines.flatMap((line) => [line.min, line.modal, line.max]).filter(isPrice);
    if (all.length === 0) continue;
    const modal =
      modals.length > 0
        ? Math.round(modals.reduce((sum, value) => sum + value, 0) / modals.length)
        : Math.round((Math.min(...all) + Math.max(...all)) / 2);
    const best = lines.reduce((a, b) => (SOURCE_RANK[b.source] > SOURCE_RANK[a.source] ? b : a));
    const sameDistrict = options.isChosenDistrict?.(best.district) ?? false;
    const centre = options.origin ? options.centreOf?.(best.district) : null;
    const measured = options.origin && !sameDistrict ? options.roadKmOf?.(best.district) : null;
    const roadKm = typeof measured === "number" && Number.isFinite(measured) ? measured : null;
    const away = !sameDistrict && Boolean(options.origin);
    mandis.push({
      key: group.key,
      market: clean(best.market),
      district: clean(best.district),
      date: group.latest,
      ageDays,
      lowest: Math.min(...all),
      highest: Math.max(...all),
      modal,
      varieties: [...new Set(lines.map((line) => clean(line.variety ?? "")).filter(Boolean))].sort(
        (a, b) => a.localeCompare(b, "en-IN"),
      ),
      source: best.source,
      sameDistrict,
      distanceKm: !away
        ? null
        : roadKm !== null
          ? toNearestFive(roadKm)
          : centre && options.origin
            ? roadDistanceKm(options.origin, centre)
            : null,
      distanceKind: !away ? null : roadKm !== null ? "road" : centre ? "estimate" : null,
      versusAverage: null,
    });
  }

  let summary: IndexSummary | null = null;
  if (mandis.length > 0) {
    const newestDate = mandis.reduce(
      (latest, mandi) => (mandi.date > latest ? mandi.date : latest),
      "",
    );
    const recent = mandis.filter((mandi) => daysBetween(mandi.date, newestDate) <= RECENT_DAYS);
    const averageModal = Math.round(
      recent.reduce((sum, mandi) => sum + mandi.modal, 0) / recent.length,
    );
    for (const mandi of recent) {
      mandi.versusAverage =
        recent.length > 1 && averageModal > 0
          ? Math.round(((mandi.modal - averageModal) / averageModal) * 100)
          : null;
    }
    const byModal = [...recent].sort(
      (a, b) => b.modal - a.modal || a.market.localeCompare(b.market, "en-IN"),
    );
    const top = byModal[0];
    const bottom = byModal[byModal.length - 1];
    summary = {
      mandis: recent.length,
      newestDate,
      lowest: Math.min(...recent.map((mandi) => mandi.lowest)),
      highest: Math.max(...recent.map((mandi) => mandi.highest)),
      averageModal,
      highestModal: { market: top.market, district: top.district, modal: top.modal },
      lowestModal: { market: bottom.market, district: bottom.district, modal: bottom.modal },
    };
  }

  return { mandis: sortIndexMandis(mandis, "nearest"), summary, olderMandis };
}

export type IndexSort = "nearest" | "highest" | "lowest";

/**
 * nearest: the chosen district's mandis, then by distance, then mandis whose
 * distance is not known (by district). highest / lowest: by modal price.
 * Fresher reports come first among equals.
 */
export function sortIndexMandis(mandis: readonly IndexMandi[], order: IndexSort): IndexMandi[] {
  const fresher = (a: IndexMandi, b: IndexMandi) =>
    b.date.localeCompare(a.date) || a.market.localeCompare(b.market, "en-IN");
  const rank = (mandi: IndexMandi) => (mandi.sameDistrict ? 0 : mandi.distanceKm !== null ? 1 : 2);
  return [...mandis].sort((a, b) => {
    if (order === "highest") return b.modal - a.modal || fresher(a, b);
    if (order === "lowest") return a.modal - b.modal || fresher(a, b);
    return (
      rank(a) - rank(b) ||
      (a.distanceKm ?? 0) - (b.distanceKm ?? 0) ||
      (rank(a) === 2 ? a.district.localeCompare(b.district, "en-IN") : 0) ||
      fresher(a, b)
    );
  });
}
