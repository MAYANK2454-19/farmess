"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { MarketForecastPanel } from "@/features/market-data/market-forecast-panel";
import { COMMODITY_NAMES } from "@/lib/market-data/commodities";
import { StateDistrictSelect } from "@/features/location/state-district-select";
import { MarketSummaryPanel } from "@/features/market-data/market-summary-panel";
import { MarketComparisonPanel } from "@/features/market-data/market-comparison-panel";
import { SourceQualityPanel } from "@/features/market-data/source-quality-panel";
import { marketPriceRecordsToCsv } from "@/lib/market-data/csv";
import { getMarketRecordFreshnessLabel } from "@/lib/market-data/record-freshness";
import {
  EMPTY_MARKET_RECORD_FILTERS,
  filterMarketPriceRecords,
  type MarketRecordFilters,
} from "@/lib/market-data/filter-records";
import { sortMarketPriceRecords, type MarketRecordSortOrder } from "@/lib/market-data/sort-records";
import {
  parseMarketSearchState,
  serializeMarketSearchState,
  type MarketSearchState,
} from "@/lib/market-data/market-search-state";
import type { MarketDataResult } from "@/lib/market-data/types";
import { MandiPriceIndex } from "./mandi-price-index";
import { MarketHistoryChart } from "./market-history-chart";
import styles from "./market-prices-explorer.module.css";

type Filters = { commodity: string; state: string; district: string; market: string };

const EMPTY_FILTERS: Filters = { commodity: "", state: "", district: "", market: "" };

function formatPrice(value: string | null): string {
  if (value === null) return "Not reported";
  const amount = Number(value);
  return Number.isFinite(amount)
    ? new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(amount)
    : "Not reported";
}

function formatDate(value: string): string {
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" }).format(
        date,
      );
}

function formatTimestamp(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

/**
 * Mandi price search with trend and forecasts, shared by the farmer and buyer
 * workspaces and by the public price page. For a member, opening it without
 * filters starts from the area saved in their profile, so they only have to
 * type the crop. A visitor (no account) sees the same reported prices; what
 * needs an account is said on the page.
 */
export function MarketPricesExplorer({ audience }: { audience: "farmer" | "buyer" | "visitor" }) {
  const visitor = audience === "visitor";
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [appliedFilters, setAppliedFilters] = useState<Filters>(EMPTY_FILTERS);
  const [result, setResult] = useState<MarketDataResult | null>(null);
  const [sortOrder, setSortOrder] = useState<MarketRecordSortOrder>("newest");
  const [draftRecordFilters, setDraftRecordFilters] = useState<MarketRecordFilters>(
    EMPTY_MARKET_RECORD_FILTERS,
  );
  const [appliedRecordFilters, setAppliedRecordFilters] = useState<MarketRecordFilters>(
    EMPTY_MARKET_RECORD_FILTERS,
  );
  const [recordFilterError, setRecordFilterError] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [shareStatus, setShareStatus] = useState("");
  const [fromProfile, setFromProfile] = useState(false);
  /** Counts the searches run, so the price index is read again with each one. */
  const [searches, setSearches] = useState(0);

  const loadPrices = useCallback(async (nextFilters: Filters) => {
    setLoading(true);
    setError("");
    setSearches((count) => count + 1);
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(nextFilters)) {
      if (value.trim()) params.set(key, value.trim());
    }

    try {
      const response = await fetch(`/api/market-prices?${params.toString()}`, {
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      const payload = (await response.json()) as MarketDataResult;
      if (!response.ok && payload.status !== "unavailable") {
        throw new Error("Market data request failed. Please try again.");
      }
      setResult(payload);
    } catch (requestError) {
      setResult(null);
      setError(
        requestError instanceof Error ? requestError.message : "Unable to load market prices.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  function updateSearchUrl(state: MarketSearchState, replace = false) {
    const url = new URL(window.location.href);
    for (const key of ["mc", "ms", "md", "mm", "from", "to", "min", "max", "sort"]) {
      url.searchParams.delete(key);
    }
    const query = serializeMarketSearchState(state);
    new URLSearchParams(query).forEach((value, key) => url.searchParams.set(key, value));
    const nextUrl = `${url.pathname}${url.search}${url.hash}`;
    if (replace) window.history.replaceState(null, "", nextUrl);
    else window.history.pushState(null, "", nextUrl);
  }

  useEffect(() => {
    function restoreSearchState() {
      const restored = parseMarketSearchState(window.location.search);
      setFilters(restored.filters);
      setAppliedFilters(restored.filters);
      setDraftRecordFilters(restored.recordFilters);
      setAppliedRecordFilters(restored.recordFilters);
      setSortOrder(restored.sortOrder);
      setRecordFilterError("");
      void loadPrices(restored.filters);
    }

    let active = true;
    const initial = parseMarketSearchState(window.location.search).filters;
    const blank = !initial.commodity && !initial.state && !initial.district && !initial.market;
    // A visitor has no profile to start from.
    if (!blank || visitor) {
      restoreSearchState();
    } else {
      // No filters in the link: start from the area saved in the profile.
      fetch("/api/profile", { headers: { Accept: "application/json" }, cache: "no-store" })
        .then((response) => (response.ok ? response.json() : null))
        .then(
          (payload: { profile?: { state?: string | null; district?: string | null } } | null) => {
            if (!active) return;
            const state = payload?.profile?.state?.trim() ?? "";
            const district = payload?.profile?.district?.trim() ?? "";
            if (!state) {
              restoreSearchState();
              return;
            }
            const next = { ...EMPTY_FILTERS, state, district };
            setFilters(next);
            setAppliedFilters(next);
            setFromProfile(true);
            void loadPrices(next);
          },
        )
        .catch(() => {
          if (active) restoreSearchState();
        });
    }
    window.addEventListener("popstate", restoreSearchState);
    return () => {
      active = false;
      window.removeEventListener("popstate", restoreSearchState);
    };
  }, [loadPrices, visitor]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAppliedFilters(filters);
    setFromProfile(false);
    updateSearchUrl({ filters, recordFilters: appliedRecordFilters, sortOrder });
    void loadPrices(filters);
  }

  function handleReset() {
    setFilters(EMPTY_FILTERS);
    setAppliedFilters(EMPTY_FILTERS);
    setFromProfile(false);
    updateSearchUrl({
      filters: EMPTY_FILTERS,
      recordFilters: appliedRecordFilters,
      sortOrder,
    });
    void loadPrices(EMPTY_FILTERS);
  }

  function handleRecordFilterSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      filterMarketPriceRecords(records, draftRecordFilters);
      setAppliedRecordFilters(draftRecordFilters);
      updateSearchUrl({ filters: appliedFilters, recordFilters: draftRecordFilters, sortOrder });
      setRecordFilterError("");
    } catch (filterError) {
      setRecordFilterError(
        filterError instanceof Error ? filterError.message : "Check the advanced filter values.",
      );
    }
  }

  function handleRecordFilterReset() {
    setDraftRecordFilters(EMPTY_MARKET_RECORD_FILTERS);
    setAppliedRecordFilters(EMPTY_MARKET_RECORD_FILTERS);
    updateSearchUrl({
      filters: appliedFilters,
      recordFilters: EMPTY_MARKET_RECORD_FILTERS,
      sortOrder,
    });
    setRecordFilterError("");
  }

  const records = result?.records ?? [];
  const filteredRecords = filterMarketPriceRecords(records, appliedRecordFilters);
  const sortedRecords = sortMarketPriceRecords(filteredRecords, sortOrder);

  async function handleCopyShareLink() {
    setShareStatus("Copying share link…");
    try {
      await navigator.clipboard.writeText(window.location.href);
      setShareStatus("Link copied. Share it with anyone who needs these filters.");
    } catch {
      setShareStatus("Could not copy automatically. Copy the URL from your browser address bar.");
    }
  }

  function handleExport() {
    if (sortedRecords.length === 0) return;

    const csv = marketPriceRecordsToCsv(sortedRecords);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const date = new Date().toISOString().slice(0, 10);

    link.href = objectUrl;
    link.download = `farmess-market-prices-${date}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }

  return (
    <main className={`content ${styles.page}`}>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Market information</p>
          <h1>Market Prices</h1>
          <p className="page-subtitle">
            {audience === "buyer"
              ? "See what mandis are reporting for the crops you buy, how prices have moved and where they may go next."
              : visitor
                ? "Compare what mandis are reporting for a crop, how prices have moved and where they may go next. No account is needed."
                : "See what mandis near you are paying, how prices have moved and where they may go next."}
          </p>
        </div>
        <div className={styles.headingActions}>
          <button className="button button-secondary" type="button" onClick={handleCopyShareLink}>
            Copy share link
          </button>
          <button
            className="button button-secondary"
            type="button"
            onClick={() => window.print()}
            disabled={loading || filteredRecords.length === 0}
          >
            Print / Save PDF
          </button>
          <button
            className="button button-secondary"
            type="button"
            onClick={handleExport}
            disabled={loading || filteredRecords.length === 0}
          >
            Export CSV
          </button>
          <button
            className="button button-secondary"
            type="button"
            onClick={() => void loadPrices(appliedFilters)}
            disabled={loading}
          >
            {loading ? "Refreshing…" : "Refresh data"}
          </button>
          {shareStatus && (
            <p className={styles.shareStatus} role="status" aria-live="polite">
              {shareStatus}
            </p>
          )}
        </div>
      </div>

      <div className="preview-banner" role="note">
        <span className="banner-dot" aria-hidden="true" />
        <span>
          <strong>Daily reported observations:</strong> these are not live quotes or guaranteed
          selling prices.
        </span>
      </div>

      {visitor ? (
        <div className={`panel ${styles.memberNote}`} role="note">
          <div>
            <strong>Selling, buying or moving produce?</strong>
            <p>
              Comparing prices is open to everyone. To list a produce lot, make or answer an offer,
              or request transport or storage, sign in with a free account.
            </p>
          </div>
          <Link href="/login" className="button button-primary">
            Sign in or create an account
          </Link>
        </div>
      ) : null}

      <section className={`panel ${styles.filterPanel}`} aria-labelledby="filter-heading">
        <div className="panel-header">
          <div>
            <h2 className="panel-title" id="filter-heading">
              Find market observations
            </h2>
            <p className="panel-caption">
              {visitor
                ? "Type a crop and choose an area. Farmess reads the latest mandi prices for it from data.gov.in and shows how the price has moved."
                : "Type a crop and choose your area. Farmess fetches today's reports and the past year of prices for it automatically; nobody has to import anything."}
              {fromProfile ? " Your area was filled in from your profile." : ""}
            </p>
          </div>
        </div>
        <form className={styles.filters} onSubmit={handleSubmit}>
          <label className="form-field">
            <span className="form-label">Commodity</span>
            <input
              className="form-control"
              value={filters.commodity}
              onChange={(event) => setFilters({ ...filters, commodity: event.target.value })}
              placeholder="e.g. Tomato"
              maxLength={100}
              list="market-commodity-names"
              autoComplete="off"
            />
            <datalist id="market-commodity-names">
              {COMMODITY_NAMES.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
          <StateDistrictSelect
            idPrefix="market-filter"
            state={filters.state}
            district={filters.district}
            onChange={(next) =>
              setFilters({ ...filters, state: next.state, district: next.district })
            }
            labelClassName="form-field"
            labelTextClassName="form-label"
            selectClassName="form-control"
          />
          <label className="form-field">
            <span className="form-label">Mandi / market</span>
            <input
              className="form-control"
              value={filters.market}
              onChange={(event) => setFilters({ ...filters, market: event.target.value })}
              placeholder="Market name"
              maxLength={100}
            />
          </label>
          <div className={styles.filterActions}>
            <button className="button button-primary" type="submit" disabled={loading}>
              {loading ? "Searching…" : "Search prices"}
            </button>
            <button
              className="button button-secondary"
              type="button"
              onClick={handleReset}
              disabled={loading}
            >
              Clear filters
            </button>
          </div>
        </form>
        <form className={styles.advancedFilters} onSubmit={handleRecordFilterSubmit}>
          <div className={styles.advancedFiltersHeading}>
            <div>
              <h3>Advanced filters</h3>
              <p>Refine the returned observations by date and modal price (₹/quintal).</p>
            </div>
          </div>
          <label className="form-field">
            <span className="form-label">From date</span>
            <input
              className="form-control"
              type="date"
              value={draftRecordFilters.fromDate}
              onChange={(event) =>
                setDraftRecordFilters({ ...draftRecordFilters, fromDate: event.target.value })
              }
            />
          </label>
          <label className="form-field">
            <span className="form-label">To date</span>
            <input
              className="form-control"
              type="date"
              value={draftRecordFilters.toDate}
              onChange={(event) =>
                setDraftRecordFilters({ ...draftRecordFilters, toDate: event.target.value })
              }
            />
          </label>
          <label className="form-field">
            <span className="form-label">Minimum modal price (₹)</span>
            <input
              className="form-control"
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              value={draftRecordFilters.minModalPrice}
              onChange={(event) =>
                setDraftRecordFilters({ ...draftRecordFilters, minModalPrice: event.target.value })
              }
              placeholder="No minimum"
            />
          </label>
          <label className="form-field">
            <span className="form-label">Maximum modal price (₹)</span>
            <input
              className="form-control"
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              value={draftRecordFilters.maxModalPrice}
              onChange={(event) =>
                setDraftRecordFilters({ ...draftRecordFilters, maxModalPrice: event.target.value })
              }
              placeholder="No maximum"
            />
          </label>
          <div className={styles.advancedFilterActions}>
            <button className="button button-primary" type="submit" disabled={loading}>
              Apply advanced filters
            </button>
            <button
              className="button button-secondary"
              type="button"
              onClick={handleRecordFilterReset}
              disabled={loading}
            >
              Clear advanced filters
            </button>
          </div>
          {recordFilterError && (
            <p className={styles.filterError} role="alert">
              {recordFilterError}
            </p>
          )}
        </form>
      </section>

      {/* The latest price at every mandi, whatever was or was not reported today. */}
      <MandiPriceIndex
        crop={appliedFilters.commodity}
        state={appliedFilters.state}
        district={appliedFilters.district}
        audience={audience}
        refresh={searches}
      />

      <section
        className={styles.resultsSection}
        aria-labelledby="results-heading"
        aria-live="polite"
      >
        <div className={styles.resultsHeading}>
          <div>
            <h2 id="results-heading">{"Today's mandi reports"}</h2>
            <p>
              {loading
                ? "Checking the selected data source…"
                : records.length === 1
                  ? `${filteredRecords.length} of 1 reported record shown`
                  : `${filteredRecords.length} of ${records.length} reported records shown`}
            </p>
          </div>
          {result && <span className={styles.sourceTag}>{result.sourceName}</span>}
        </div>

        {loading && (
          <div className={`panel ${styles.statePanel}`} role="status">
            <span className={styles.spinner} aria-hidden="true" />
            <strong>Loading market data</strong>
            <p>Connecting to the configured market-data source.</p>
          </div>
        )}

        {!loading && error && (
          <div className={`panel ${styles.statePanel}`} role="alert">
            <strong>Could not load market prices</strong>
            <p>{error}</p>
            <button
              className="button button-secondary"
              type="button"
              onClick={() => void loadPrices(appliedFilters)}
            >
              Try again
            </button>
          </div>
        )}

        {!loading && result?.status === "unavailable" && (
          <div className={`panel ${styles.statePanel}`} role="status">
            <strong>Market source unavailable</strong>
            <p>{result.message}</p>
            <p className={styles.muted}>No sample prices are shown in place of source data.</p>
            <p className={styles.timestamp}>Last checked: {formatTimestamp(result.retrievedAt)}</p>
          </div>
        )}

        {!loading && result?.status === "no-data" && (
          <div className={`panel ${styles.statePanel}`} role="status">
            <strong>Nothing reported today for these filters yet</strong>
            <p>
              {appliedFilters.commodity.trim() && appliedFilters.state.trim()
                ? "Mandis send their prices during the day, and not every mandi reports every day. The mandi price index above shows the latest price each mandi has reported."
                : "The source returned no records for these filters. Try a broader commodity, state or market search."}
            </p>
            <p className={styles.timestamp}>Last checked: {formatTimestamp(result.retrievedAt)}</p>
          </div>
        )}

        {!loading && result?.status === "stale" && (
          <div className={styles.staleNotice} role="status">
            <strong>Older observations</strong>
            <span>{result.message}</span>
          </div>
        )}

        {!loading && result && result.sourceQuality.received > 0 && (
          <SourceQualityPanel quality={result.sourceQuality} />
        )}

        {!loading && filteredRecords.length > 0 && <MarketSummaryPanel records={filteredRecords} />}

        {!loading && filteredRecords.length > 0 && (
          <MarketComparisonPanel records={filteredRecords} />
        )}

        {!loading && filteredRecords.length > 0 && <MarketHistoryChart records={filteredRecords} />}

        {!loading && (
          <MarketForecastPanel
            crop={appliedFilters.commodity}
            market={appliedFilters.market}
            state={appliedFilters.state}
            district={appliedFilters.district}
            signedIn={!visitor}
          />
        )}

        {!loading && records.length > 0 && filteredRecords.length === 0 && (
          <div className={`panel ${styles.statePanel}`} role="status">
            <strong>No observations match these advanced filters</strong>
            <p>
              Widen the date or modal-price range, or clear the advanced filters to see all returned
              records.
            </p>
          </div>
        )}

        {!loading && filteredRecords.length > 0 && (
          <>
            <div className={styles.listToolbar}>
              <p>Choose how market observations are ordered.</p>
              <label className={styles.sortControl}>
                <span>Sort by</span>
                <select
                  className="form-control"
                  value={sortOrder}
                  onChange={(event) => {
                    const nextSort = event.target.value as MarketRecordSortOrder;
                    setSortOrder(nextSort);
                    updateSearchUrl({
                      filters: appliedFilters,
                      recordFilters: appliedRecordFilters,
                      sortOrder: nextSort,
                    });
                  }}
                  aria-label="Sort market observations"
                >
                  <option value="newest">Newest observation</option>
                  <option value="oldest">Oldest observation</option>
                  <option value="modal-high">Highest modal price</option>
                  <option value="modal-low">Lowest modal price</option>
                </select>
              </label>
            </div>
            <div className={styles.recordList}>
              {sortedRecords.map((record) => {
                const freshness = getMarketRecordFreshnessLabel(record.observationDate);

                return (
                  <article className={`panel ${styles.recordCard}`} key={record.id}>
                    <div className={styles.recordTop}>
                      <div>
                        <h3>{record.commodity}</h3>
                        <p>
                          {[record.variety, record.market, record.district, record.state]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>
                      <div className={styles.recordBadges}>
                        <span className={styles.reportedTag}>Reported</span>
                        <span
                          className={`${styles.freshnessTag} ${styles[`freshness${freshness.status}`]}`}
                          title={freshness.explanation}
                        >
                          {freshness.label}
                        </span>
                      </div>
                    </div>
                    <div className={styles.priceGrid}>
                      <div>
                        <span>Minimum</span>
                        <strong>₹{formatPrice(record.minPrice)}</strong>
                      </div>
                      <div>
                        <span>Modal</span>
                        <strong>₹{formatPrice(record.modalPrice)}</strong>
                      </div>
                      <div>
                        <span>Maximum</span>
                        <strong>₹{formatPrice(record.maxPrice)}</strong>
                      </div>
                    </div>
                    <div className={styles.recordMeta}>
                      <span>
                        Observed: <strong>{formatDate(record.observationDate)}</strong>
                      </span>
                      <span>
                        Unit: <strong>₹ per quintal</strong>
                      </span>
                      <span>
                        Retrieved: <strong>{formatTimestamp(record.retrievedAt)}</strong>
                      </span>
                    </div>
                    <a
                      className={styles.sourceLink}
                      href={record.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      View source resource <span aria-hidden="true">↗</span>
                    </a>
                  </article>
                );
              })}
            </div>
          </>
        )}
      </section>
    </main>
  );
}
