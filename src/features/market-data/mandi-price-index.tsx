"use client";

import { useEffect, useMemo, useState } from "react";
import {
  sortIndexMandis,
  type IndexSort,
  type ListedMandi,
  type PriceIndexAnswer,
} from "@/lib/market-data/price-index";
import { NetPriceWindow } from "./net-price-window";
import styles from "./mandi-price-index.module.css";

/*
 * The mandi price index on the price page: for the crop that was searched,
 * the latest reported price at every mandi of the state, nearest first, with
 * the lowest, usual and highest price side by side. It is drawn on every
 * search, for members and visitors alike, and each mandi opens the window
 * that works out what a load would leave after costs.
 */

const PENDING_CHECK_MS = 8_000;
const PENDING_CHECKS = 15;

const numberFormat = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const rupees = (value: number) => `₹${numberFormat.format(Math.round(value))}`;

function shortDate(date: string): string {
  return new Date(`${date}T00:00:00.000Z`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

function readAt(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function reportedText(mandi: ListedMandi): string {
  if (mandi.ageDays <= 0) return "Reported today";
  if (mandi.ageDays === 1) return "Reported yesterday";
  return `Reported on ${shortDate(mandi.date)}, ${mandi.ageDays} days ago`;
}

function versusText(percent: number): string {
  if (percent === 0) return "At the average";
  return percent > 0 ? `${percent}% above average` : `${-percent}% below average`;
}

type Loaded = { key: string; data?: PriceIndexAnswer; error?: string };

function usePriceIndex(crop: string, state: string, district: string, refresh: number) {
  const key = `${crop.trim()}|${state.trim()}|${district.trim()}|${refresh}`;
  const [value, setValue] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!crop.trim() || !state.trim()) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let checks = 0;

    async function load() {
      const params = new URLSearchParams({ crop: crop.trim(), state: state.trim() });
      if (district.trim()) params.set("district", district.trim());
      try {
        const response = await fetch(`/api/market-index?${params.toString()}`, {
          headers: { Accept: "application/json" },
        });
        if (!response.ok) throw new Error("failed");
        const data = (await response.json()) as PriceIndexAnswer;
        if (!active) return;
        setValue({ key, data });
        // Distances arrive a few at a time while districts are placed on the map.
        if (data.distancesPending && checks < PENDING_CHECKS) {
          checks += 1;
          timer = setTimeout(load, PENDING_CHECK_MS);
        }
      } catch {
        if (active) {
          setValue({ key, error: "The mandi price index could not be loaded. Please try again." });
        }
      }
    }

    void load();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [key, crop, state, district]);

  return value && value.key === key ? value : null;
}

export function MandiPriceIndex({
  crop,
  state,
  district,
  audience,
  refresh = 0,
}: {
  crop: string;
  state: string;
  district: string;
  audience: "farmer" | "buyer" | "visitor";
  /** Changes whenever the search above is run again, so the index is read again too. */
  refresh?: number;
}) {
  const loaded = usePriceIndex(crop, state, district, refresh);
  const [sort, setSort] = useState<IndexSort>("nearest");
  const [opened, setOpened] = useState<string | null>(null);
  const data = loaded?.data;
  const mandis = useMemo(
    () => (data ? (sortIndexMandis(data.mandis, sort) as ListedMandi[]) : []),
    [data, sort],
  );
  const buying = audience === "buyer";

  if (!crop.trim()) {
    return (
      <section className={`panel ${styles.panel}`} aria-labelledby="mandi-index-heading">
        <h2 id="mandi-index-heading">Mandi price index</h2>
        <p className={styles.caption}>
          Search for a crop above to see its latest price at every mandi near you, with the lowest,
          usual and highest price side by side.
        </p>
      </section>
    );
  }
  if (!state.trim()) {
    return (
      <section className={`panel ${styles.panel}`} aria-labelledby="mandi-index-heading">
        <h2 id="mandi-index-heading">Mandi price index</h2>
        <p className={styles.caption}>
          Choose your state and district above to see the mandis near you and what each one is
          paying.
        </p>
      </section>
    );
  }

  const summary = data?.summary ?? null;
  const gap = summary ? summary.highestModal.modal - summary.lowestModal.modal : 0;

  return (
    <section className={`panel ${styles.panel}`} aria-labelledby="mandi-index-heading">
      <div className={styles.heading}>
        <div>
          <h2 id="mandi-index-heading">Mandi price index</h2>
          <p className={styles.caption}>
            {data?.distancesFrom
              ? `The latest reported price of ${data.crop} at every mandi in ${data.state}, nearest to ${data.distancesFrom} district first.`
              : data?.state
                ? `The latest reported price of ${data.crop} at every mandi in ${data.state}. Choose your district above to see the nearest mandis first.`
                : "The latest reported price at every mandi of the state, read from data.gov.in."}
          </p>
        </div>
        <span className={styles.unitTag}>₹ per quintal</span>
      </div>

      {!loaded ? (
        <p className={styles.state} role="status">
          <span className={styles.dot} aria-hidden="true" />
          Reading the latest mandi prices from data.gov.in…
        </p>
      ) : loaded.error ? (
        <p className={styles.state} role="alert">
          {loaded.error}
        </p>
      ) : data && data.status === "no_reports" ? (
        <p className={styles.state} role="status">
          {`No mandi in ${data.state} has reported ${data.crop} in the last 30 days.`}
          {data.live
            ? ""
            : " data.gov.in could not be read just now, so only saved reports were checked."}
        </p>
      ) : data && summary ? (
        <>
          <div className={styles.tiles}>
            <div className={styles.tile}>
              <span>Lowest price reported</span>
              <strong>{rupees(summary.lowest)}</strong>
            </div>
            <div className={styles.tile}>
              <span>Average usual price</span>
              <strong>{rupees(summary.averageModal)}</strong>
            </div>
            <div className={styles.tile}>
              <span>Highest price reported</span>
              <strong>{rupees(summary.highest)}</strong>
            </div>
            <div className={styles.tile}>
              <span>Mandis reporting this week</span>
              <strong>{summary.mandis}</strong>
            </div>
          </div>
          {summary.mandis > 1 && gap > 0 ? (
            <p className={styles.lead}>
              {`The highest usual price is ${rupees(summary.highestModal.modal)} at ${summary.highestModal.market} and the lowest is ${rupees(summary.lowestModal.modal)} at ${summary.lowestModal.market}: a difference of ${rupees(gap)} per quintal before transport and other costs.`}
            </p>
          ) : null}

          <div className={styles.toolbar}>
            <p>
              {buying
                ? "Open a mandi to see what a load would cost you there after transport and charges."
                : "Open a mandi to see what a load would leave you there after transport and charges."}
            </p>
            <label className={styles.sort}>
              <span>Order</span>
              <select
                className="form-control"
                value={sort}
                onChange={(event) => setSort(event.target.value as IndexSort)}
                aria-label="Order of the mandis"
              >
                <option value="nearest">Nearest first</option>
                <option value="highest">Highest price first</option>
                <option value="lowest">Lowest price first</option>
              </select>
            </label>
          </div>

          <ul className={styles.rows}>
            {mandis.map((mandi) => (
              <li className={styles.row} key={mandi.key}>
                <div className={styles.name}>
                  <strong>{mandi.market}</strong>
                  <span>
                    {mandi.districtName}
                    {mandi.varieties.length > 0 ? ` · ${mandi.varieties.join(", ")}` : ""}
                  </span>
                  <span className={styles.tags}>
                    {mandi.sameDistrict ? (
                      <span className={styles.own}>Your district</span>
                    ) : mandi.distanceKm !== null ? (
                      <span className={styles.distance}>{`about ${mandi.distanceKm} km`}</span>
                    ) : null}
                    <span className={mandi.ageDays > 2 ? styles.old : styles.fresh}>
                      {reportedText(mandi)}
                    </span>
                  </span>
                </div>
                <div className={styles.price}>
                  <span>Lowest</span>
                  <strong>{rupees(mandi.lowest)}</strong>
                </div>
                <div className={`${styles.price} ${styles.usual}`}>
                  <span>Usual (modal)</span>
                  <strong>{rupees(mandi.modal)}</strong>
                </div>
                <div className={styles.price}>
                  <span>Highest</span>
                  <strong>{rupees(mandi.highest)}</strong>
                </div>
                <div className={styles.versus}>
                  {mandi.versusAverage === null ? null : (
                    <span
                      className={
                        mandi.versusAverage > 0
                          ? styles.above
                          : mandi.versusAverage < 0
                            ? styles.below
                            : styles.level
                      }
                    >
                      {versusText(mandi.versusAverage)}
                    </span>
                  )}
                </div>
                <button
                  className={`button button-primary ${styles.open}`}
                  type="button"
                  onClick={() => setOpened(mandi.key)}
                >
                  {buying ? "See what it costs" : "See what you keep"}
                </button>
              </li>
            ))}
          </ul>

          <p className={styles.note}>
            {data.live
              ? `Read from data.gov.in (AGMARKNET) on ${readAt(data.retrievedAt)}. These are the prices each mandi reported for that day, not live quotes.`
              : "data.gov.in could not be read just now, so these are the latest reports Farmess has saved. They are the prices each mandi reported for that day, not live quotes."}
            {data.distancesFrom ? " Distances are approximate, between district centres." : ""}
            {data.distancesPending ? " More distances are being worked out." : ""}
            {data.olderMandis === 1
              ? " 1 more mandi has not reported this crop in the last 30 days and is not listed."
              : data.olderMandis > 1
                ? ` ${data.olderMandis} more mandis have not reported this crop in the last 30 days and are not listed.`
                : ""}
          </p>

          <NetPriceWindow
            open={opened !== null}
            onClose={() => setOpened(null)}
            crop={data.crop}
            mandis={data.mandis}
            selectedKey={opened ?? ""}
            onSelect={setOpened}
            defaultMode={buying ? "buy" : "sell"}
            transportHref={audience === "farmer" ? "/farmer/logistics" : undefined}
            signInHref={audience === "visitor" ? "/login" : undefined}
          />
        </>
      ) : null}
    </section>
  );
}
