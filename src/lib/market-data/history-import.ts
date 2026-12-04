import type { MarketObservationImportRow } from "./import-batch.ts";
import { normalizeOgdResponseWithDiagnostics, SOURCE_NAME } from "./normalize.ts";
import {
  fetchOgdHistory,
  historyDateToIso,
  OGD_HISTORY_RESOURCE_URL,
  type HistoryFetchDeps,
  type OgdHistoryRequest,
  type OgdHistoryResult,
} from "./ogd-history.ts";
import type { MarketPriceRecord, MarketSourceQuality } from "./types.ts";

/**
 * Shared steps of every past-price import (the admin's manual import and the
 * automatic one that runs when a farmer or buyer looks up a crop): continue
 * from what is already saved, and turn source records into database rows.
 */

/** What Farmess already holds from the history source for the same filters and period. */
export type SavedCoverage = {
  savedCount: number;
  newestDate: string | null;
  oldestDate: string | null;
};

function rupeesToPaise(value: string | null): number | null | undefined {
  if (value === null) return null;
  const paise = Math.round(Number(value) * 100);
  return Number.isSafeInteger(paise) && paise >= 0 ? paise : undefined;
}

/** Validated price records -> rows for market_observations. Future-dated rows are dropped. */
export function priceRecordsToRows(
  records: readonly MarketPriceRecord[],
  retrievedAt: string,
  sourceUrl: string,
): MarketObservationImportRow[] {
  const today = retrievedAt.slice(0, 10);
  return records
    .filter((record) => record.observationDate <= today)
    .flatMap((record) => {
      const min = rupeesToPaise(record.minPrice);
      const max = rupeesToPaise(record.maxPrice);
      const modal = rupeesToPaise(record.modalPrice);
      if (min === undefined || max === undefined || modal === undefined) return [];
      return [
        {
          crop: record.commodity,
          variety: record.variety,
          district: record.district,
          state: record.state,
          market_name: record.market,
          min_price_paise_per_quintal: min,
          max_price_paise_per_quintal: max,
          modal_price_paise_per_quintal: modal,
          observation_date: record.observationDate,
          retrieved_at: retrievedAt,
          source_name: SOURCE_NAME,
          source_url: sourceUrl,
        },
      ];
    });
}

/** Raw history-resource records -> validated rows, with the source-quality counts. */
export function historyRecordsToRows(
  records: Record<string, unknown>[],
  retrievedAt: string,
): { rows: MarketObservationImportRow[]; quality: MarketSourceQuality } {
  const normalized = normalizeOgdResponseWithDiagnostics({ records }, retrievedAt);
  return {
    rows: priceRecordsToRows(normalized.records, retrievedAt, OGD_HISTORY_RESOURCE_URL),
    quality: normalized.quality,
  };
}

/**
 * Mandi reports reach data.gov.in late: a day's prices for one mandi can be
 * added weeks after that day (Rajouri's potato reports for October 2026 were
 * not there at the end of November and were there in December). So "the newest
 * saved date" says nothing about the days before it, and every refresh reads
 * this many recent days again.
 */
export const RECHECK_DAYS = 90;
/** Saved history counts as reaching the start when it gets within this many days of it. */
export const START_TOLERANCE_DAYS = 14;

const MS_PER_DAY = 86_400_000;
const shiftDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00.000Z`) + days * MS_PER_DAY).toISOString().slice(0, 10);

export type HistoryFetchPlan = {
  /** True when nothing is saved yet: the whole period is read in one go. */
  first: boolean;
  /** The source is read from its newest row back to this date, whatever is saved. */
  recheckFrom: string;
  /** True when days older than that may still be missing and are read afterwards. */
  readOlder: boolean;
};

/**
 * What one run reads, judged from what is saved. Nothing saved: the whole
 * period. Otherwise the recent days again (back to the newest saved date when
 * that is older still), and after that the older days unless the saved history
 * already reaches the start of the period. `oldestDate` may be left out; older
 * days are then always checked.
 */
export function planHistoryFetch(
  fromDate: string,
  today: string,
  coverage: Pick<SavedCoverage, "savedCount" | "newestDate"> & { oldestDate?: string | null },
): HistoryFetchPlan {
  const newestSaved = coverage.newestDate;
  if (!newestSaved || coverage.savedCount <= 0) {
    return { first: true, recheckFrom: fromDate, readOlder: false };
  }
  const recent = shiftDays(today, -RECHECK_DAYS);
  const wanted = newestSaved < recent ? newestSaved : recent;
  const recheckFrom = wanted > fromDate ? wanted : fromDate;
  const olderIsSaved =
    typeof coverage.oldestDate === "string" &&
    coverage.oldestDate <= shiftDays(fromDate, START_TOLERANCE_DAYS);
  return { first: false, recheckFrom, readOlder: recheckFrom > fromDate && !olderIsSaved };
}

export type ContinuedHistoryResult = OgdHistoryResult & {
  /** True when this run had nothing older left to fetch: it only read the recent days again. */
  recheckOnly: boolean;
  /** True when the recent days could be read again only in part (row or time limit of one run). */
  recheckLimited: boolean;
};

/**
 * Fetch history newest-first, continuing an earlier import for the same
 * filters. The recent days are always read again from the top of the source's
 * list (see RECHECK_DAYS), so reports that were added late are picked up. If
 * older days were never reached, reading then carries on further back from
 * roughly where the earlier run stopped: the saved-row count is used as the
 * source offset, so some already-saved rows may be read again; they are simply
 * overwritten with the same values.
 *
 * While older days are still to be read, the recheck may use only half of the
 * run's rows and time. Otherwise a large area (a whole state) would spend
 * every run reading its newest rows again and never get any further back.
 */
export async function fetchHistoryContinuing(
  base: Omit<OgdHistoryRequest, "fromDate" | "startOffset">,
  fromDate: string,
  coverage: Pick<SavedCoverage, "savedCount" | "newestDate"> & { oldestDate?: string | null },
  deps: HistoryFetchDeps = {},
  today?: string,
): Promise<ContinuedHistoryResult> {
  const now = deps.now ?? Date.now;
  const plan = planHistoryFetch(
    fromDate,
    today ?? new Date(now()).toISOString().slice(0, 10),
    coverage,
  );
  if (plan.first) {
    const whole = await fetchOgdHistory({ ...base, fromDate }, deps);
    return { ...whole, recheckOnly: false, recheckLimited: false };
  }

  const startedAt = now();
  const first = await fetchOgdHistory(
    {
      ...base,
      fromDate: plan.recheckFrom,
      ...(plan.readOlder
        ? {
            maxRecords: Math.max(1, Math.floor(base.maxRecords / 2)),
            deadline: startedAt + Math.floor(Math.max(0, base.deadline - startedAt) / 2),
          }
        : {}),
    },
    deps,
  );
  const recheckLimited = first.stopReason === "max_records" || first.stopReason === "time_limit";
  if (first.stopReason === "rate_limited" || first.stopReason === "source_error") {
    return { ...first, recheckOnly: false, recheckLimited: false };
  }
  if (!plan.readOlder) return { ...first, recheckOnly: true, recheckLimited };
  // The source's list ended inside the recent days: there is nothing older to read.
  if (first.stopReason === "no_more_records") {
    return { ...first, recheckOnly: false, recheckLimited: false };
  }

  const newestSaved = coverage.newestDate ?? "";
  const fresh = first.records.filter(
    (record) => (historyDateToIso(record.arrival_date) ?? "") > newestSaved,
  ).length;
  const older = await fetchOgdHistory(
    {
      ...base,
      fromDate,
      // Never before the rows just read, and past the rows an earlier run saved.
      startOffset: Math.max(first.records.length, coverage.savedCount + fresh),
      maxRecords: Math.max(1, base.maxRecords - first.records.length),
    },
    deps,
  );
  const dates = [first.oldestDate, older.oldestDate, first.newestDate, older.newestDate]
    .filter((value): value is string => Boolean(value))
    .sort();
  return {
    records: [...first.records, ...older.records],
    requests: first.requests + older.requests,
    pageSize: first.pageSize ?? older.pageSize,
    sourceTotal: first.sourceTotal ?? older.sourceTotal,
    rowsRead: first.rowsRead + older.rowsRead,
    oldestDate: dates[0] ?? null,
    newestDate: dates[dates.length - 1] ?? null,
    stopReason: older.stopReason,
    ...(older.errorMessage ? { errorMessage: older.errorMessage } : {}),
    recheckOnly: false,
    recheckLimited,
  };
}
