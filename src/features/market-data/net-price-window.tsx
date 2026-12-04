"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ListedMandi } from "@/lib/market-data/price-index";
import {
  cleanAssumptions,
  compareTrades,
  COST_IDS,
  costTips,
  DEFAULT_ASSUMPTIONS,
  estimateTrade,
  type CostAssumptions,
  type CostId,
  type CostTip,
  type MandiQuote,
  type PriceBasis,
  type TradeEstimate,
  type TradeMode,
} from "@/lib/market-data/trade-costs";
import styles from "./net-price-window.module.css";

/*
 * The window that opens from the mandi price index: what a load would leave
 * after costs if it were sold at the chosen mandi (or what it would cost in
 * all if bought there), and the same load at the other mandis, ranked. The
 * prices are reported ones; every cost is the person's own figure, starting
 * from general assumptions that are said to be assumptions.
 */

const STORAGE_KEY = "farmess.tradeCosts.v1";
/** Mandis listed in the comparison before "Show all". */
const SHOWN = 10;

type NumberField = Exclude<keyof CostAssumptions, "priceBasis" | "returnCharged">;
type Fields = Record<NumberField, string>;

const COST_FIELDS: { key: NumberField; label: string; unit: string }[] = [
  { key: "vehicleRatePerKm", label: "Vehicle hire", unit: "₹ per km" },
  { key: "vehicleLoad", label: "One vehicle carries", unit: "quintals" },
  { key: "loadingPerQuintal", label: "Loading and unloading", unit: "₹ per quintal" },
  { key: "packingPerQuintal", label: "Bags, crates and packing", unit: "₹ per quintal" },
  { key: "marketFeePercent", label: "Market fee", unit: "% of sale value" },
  { key: "commissionPercent", label: "Commission", unit: "% of sale value" },
  { key: "otherPerQuintal", label: "Weighing and other mandi charges", unit: "₹ per quintal" },
  { key: "lossPercent", label: "Weight or quality lost on the way", unit: "% of the load" },
  { key: "localDistanceKm", label: "Distance to a mandi in your own district", unit: "km" },
];

const COST_LABEL: Record<CostId, string> = {
  transport: "Transport",
  loading: "Loading and unloading",
  packing: "Bags, crates and packing",
  marketFee: "Market fee",
  commission: "Commission",
  other: "Weighing and other mandi charges",
  loss: "Weight or quality lost on the way",
};

const numberFormat = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const rupees = (value: number) =>
  `${value < 0 ? "-" : ""}₹${numberFormat.format(Math.abs(Math.round(value)))}`;
const plain = (value: number) => String(Math.round(value * 100) / 100);

function shortDate(date: string): string {
  return new Date(`${date}T00:00:00.000Z`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

function toFields(assumptions: CostAssumptions): Fields {
  const fields = {} as Fields;
  for (const key of Object.keys(DEFAULT_ASSUMPTIONS) as (keyof CostAssumptions)[]) {
    if (key !== "priceBasis" && key !== "returnCharged") fields[key] = plain(assumptions[key]);
  }
  return fields;
}

/** The person's own cost figures, as they last left them on this device. */
function readSaved(): CostAssumptions {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as { assumptions?: unknown }) : null;
    return cleanAssumptions(parsed?.assumptions as Partial<CostAssumptions> | undefined);
  } catch {
    return { ...DEFAULT_ASSUMPTIONS };
  }
}

function toQuote(mandi: ListedMandi): MandiQuote {
  return {
    key: mandi.key,
    market: mandi.market,
    district: mandi.districtName,
    date: mandi.date,
    lowest: mandi.lowest,
    modal: mandi.modal,
    highest: mandi.highest,
    distanceKm: mandi.distanceKm,
    sameDistrict: mandi.sameDistrict,
  };
}

function distanceText(estimate: TradeEstimate): string {
  if (estimate.distanceKm === null) return "Distance not known";
  if (estimate.distanceSource === "own_district") return "In your district";
  return `about ${Math.round(estimate.distanceKm)} km`;
}

function TipLine({ tip, mode }: { tip: CostTip; mode: TradeMode }) {
  switch (tip.kind) {
    case "better_mandi":
      return (
        <li>
          {mode === "sell"
            ? `${tip.market} in ${tip.district} district leaves about ${rupees(tip.gainPerQuintal)} more per quintal after costs, ${rupees(tip.gainTotal)} more on this load.`
            : `${tip.market} in ${tip.district} district would cost about ${rupees(tip.gainPerQuintal)} less per quintal after costs, ${rupees(tip.gainTotal)} less on this load.`}
        </li>
      );
    case "share_vehicle":
      return (
        <li>
          {`Your load fills about ${tip.fillPercent}% of the vehicle. Sharing the trip could bring transport down from ${rupees(tip.transport)} to about ${rupees(tip.sharedTransport)}.`}
        </li>
      );
    case "grading":
      return (
        <li>
          {`The highest price reported here is ${rupees(tip.gapPerQuintal)} per quintal above the usual price. Sorting and grading your produce before the sale can bring you closer to it.`}
        </li>
      );
    case "loss":
      return (
        <li>
          {`Every 1% of the load lost on the way costs about ${rupees(tip.perPercent)}. Crates, careful loading and a covered vehicle reduce the loss.`}
        </li>
      );
  }
}

function WindowBody({
  crop,
  mandis,
  selectedKey,
  onSelect,
  onClose,
  defaultMode,
  transportHref,
  signInHref,
}: {
  crop: string;
  mandis: readonly ListedMandi[];
  selectedKey: string;
  onSelect: (key: string) => void;
  onClose: () => void;
  defaultMode: TradeMode;
  transportHref?: string;
  signInHref?: string;
}) {
  const [saved] = useState(readSaved);
  // Selling or buying starts from the kind of account, not from what was last looked at.
  const [mode, setMode] = useState<TradeMode>(defaultMode);
  const [fields, setFields] = useState<Fields>(() => toFields(saved));
  const [priceBasis, setPriceBasis] = useState<PriceBasis>(saved.priceBasis);
  const [returnCharged, setReturnCharged] = useState(saved.returnCharged);
  const [distances, setDistances] = useState<Record<string, string>>({});
  const [showAll, setShowAll] = useState(false);

  const assumptions = useMemo(() => {
    const numbers: Partial<CostAssumptions> = { priceBasis, returnCharged };
    for (const [key, value] of Object.entries(fields) as [NumberField, string][]) {
      // An emptied box counts as nothing charged; the limits are applied below.
      numbers[key] = value.trim() === "" ? 0 : Number(value);
    }
    return cleanAssumptions(numbers);
  }, [fields, priceBasis, returnCharged]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ assumptions }));
    } catch {
      // Private browsing or a full store: the figures simply are not remembered.
    }
  }, [assumptions]);

  const quotes = useMemo(() => mandis.map(toQuote), [mandis]);
  const entered = useMemo(() => {
    const out: Record<string, number> = {};
    for (const [key, value] of Object.entries(distances)) {
      const km = Number(value);
      if (value.trim() !== "" && Number.isFinite(km) && km >= 0 && km <= 3000) out[key] = km;
    }
    return out;
  }, [distances]);
  const ranked = useMemo(
    () => compareTrades(quotes, assumptions, mode, entered),
    [quotes, assumptions, mode, entered],
  );

  const quote = quotes.find((item) => item.key === selectedKey) ?? quotes[0];
  const chosen = ranked.find((item) => item.key === quote?.key);
  if (!quote || !chosen) return null;

  const selling = mode === "sell";
  const tips = costTips(chosen, quote, ranked, assumptions, mode);
  const atLowest = estimateTrade(
    quote,
    { ...assumptions, priceBasis: "lowest" },
    mode,
    entered[quote.key],
  );
  const atHighest = estimateTrade(
    quote,
    { ...assumptions, priceBasis: "highest" },
    mode,
    entered[quote.key],
  );
  const best = ranked.find((item) => item.complete);
  const listed = showAll ? ranked : ranked.slice(0, SHOWN);
  const visible = listed.some((item) => item.key === chosen.key) ? listed : [...listed, chosen];
  const quantity = plain(assumptions.quantity);

  const setField = (key: NumberField, value: string) => setFields({ ...fields, [key]: value });
  const reset = () => {
    setFields(toFields({ ...DEFAULT_ASSUMPTIONS, quantity: assumptions.quantity }));
    setPriceBasis(DEFAULT_ASSUMPTIONS.priceBasis);
    setReturnCharged(DEFAULT_ASSUMPTIONS.returnCharged);
  };

  return (
    <div className={styles.window}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>Approximate comparison</p>
          <h2 id="net-price-title">
            {selling ? `Selling ${crop} at ${quote.market}` : `Buying ${crop} at ${quote.market}`}
          </h2>
          <p className={styles.sub}>
            {`${quote.district} district. Reported on ${shortDate(quote.date)}: lowest ${rupees(quote.lowest)}, usual ${rupees(quote.modal)}, highest ${rupees(quote.highest)} per quintal.`}
          </p>
        </div>
        <button className="button button-secondary" type="button" onClick={onClose}>
          Close
        </button>
      </header>

      <div className={styles.body}>
        <section className={styles.load} aria-labelledby="net-price-load">
          <div className={styles.modes} role="group" aria-label="What you want to do">
            <button
              type="button"
              className={selling ? styles.modeOn : styles.mode}
              aria-pressed={selling}
              onClick={() => setMode("sell")}
            >
              I am selling
            </button>
            <button
              type="button"
              className={!selling ? styles.modeOn : styles.mode}
              aria-pressed={!selling}
              onClick={() => setMode("buy")}
            >
              I am buying
            </button>
          </div>
          <h3 id="net-price-load">Your load</h3>
          <div className={styles.fields}>
            <label className="form-field">
              <span className="form-label">Quantity (quintals)</span>
              <input
                className="form-control"
                type="number"
                min="0.1"
                step="any"
                inputMode="decimal"
                value={fields.quantity}
                onChange={(event) => setField("quantity", event.target.value)}
              />
            </label>
            <label className="form-field">
              <span className="form-label">Price to use</span>
              <select
                className="form-control"
                value={priceBasis}
                onChange={(event) => setPriceBasis(event.target.value as PriceBasis)}
              >
                <option value="modal">Usual (modal) price</option>
                <option value="lowest">Lowest reported price</option>
                <option value="highest">Highest reported price</option>
              </select>
            </label>
            <label className={`form-field ${styles.wide}`}>
              <span className="form-label">Distance to this mandi (km)</span>
              <input
                className="form-control"
                type="number"
                min="0"
                step="any"
                inputMode="decimal"
                value={distances[quote.key] ?? ""}
                placeholder={chosen.distanceKm === null ? "" : plain(chosen.distanceKm)}
                onChange={(event) =>
                  setDistances({ ...distances, [quote.key]: event.target.value })
                }
              />
              <span className={styles.hint}>
                {chosen.distanceSource === "entered"
                  ? "Your own distance is used for this mandi."
                  : chosen.distanceSource === "own_district"
                    ? `This mandi is in your own district, so ${plain(assumptions.localDistanceKm)} km is used. Enter the real distance from your village if you know it.`
                    : chosen.distanceSource === "estimate"
                      ? `About ${plain(chosen.distanceKm ?? 0)} km between the two district centres. Enter the real distance from your village if you know it.`
                      : "The distance is not known. Enter it so that transport is counted."}
              </span>
            </label>
          </div>
        </section>

        <div className={styles.side}>
          <section className={styles.result} aria-labelledby="net-price-result" aria-live="polite">
            <h3 id="net-price-result">{selling ? "What you may keep" : "What it may cost you"}</h3>
            <table className={styles.breakdown}>
              <tbody>
                <tr>
                  <th scope="row">
                    {selling
                      ? `Sale value: ${quantity} quintals at ${rupees(chosen.price)}`
                      : `Price of the produce: ${quantity} quintals at ${rupees(chosen.price)}`}
                  </th>
                  <td>{rupees(chosen.goodsValue)}</td>
                </tr>
                {COST_IDS.map((id) => (
                  <tr key={id}>
                    <th scope="row">
                      {COST_LABEL[id]}
                      {id === "transport" && chosen.distanceKm !== null ? (
                        <span className={styles.detail}>
                          {chosen.trips === 1
                            ? `1 trip of ${plain(chosen.distanceKm)} km`
                            : `${chosen.trips} trips of ${plain(chosen.distanceKm)} km`}
                        </span>
                      ) : null}
                      {id === "transport" && chosen.distanceKm === null ? (
                        <span className={styles.detail}>
                          Not counted: the distance is not known
                        </span>
                      ) : null}
                    </th>
                    <td>
                      {selling ? "- " : "+ "}
                      {rupees(chosen.costs[id])}
                    </td>
                  </tr>
                ))}
                <tr className={styles.totalRow}>
                  <th scope="row">{selling ? "Left after costs" : "Cost in all"}</th>
                  <td>{rupees(chosen.total)}</td>
                </tr>
              </tbody>
            </table>
            <p className={styles.headline}>
              {selling
                ? chosen.total >= 0
                  ? `You may keep about ${rupees(chosen.total)}, which is ${rupees(chosen.perQuintal)} per quintal.`
                  : `At this price the costs are about ${rupees(-chosen.total)} more than the sale value.`
                : `It may cost you about ${rupees(chosen.total)}, which is ${rupees(chosen.perQuintal)} per quintal.`}
            </p>
            {quote.lowest !== quote.highest ? (
              <p className={styles.range}>
                {selling
                  ? `At the lowest reported price you would keep about ${rupees(atLowest.perQuintal)} per quintal, and at the highest about ${rupees(atHighest.perQuintal)}.`
                  : `At the lowest reported price it would cost about ${rupees(atLowest.perQuintal)} per quintal, and at the highest about ${rupees(atHighest.perQuintal)}.`}
              </p>
            ) : null}
          </section>

          {tips.length > 0 ? (
            <section className={styles.tips} aria-labelledby="net-price-tips">
              <h3 id="net-price-tips">{selling ? "Ways to keep more" : "Ways to pay less"}</h3>
              <ul>
                {tips.map((tip) => (
                  <TipLine key={tip.kind} tip={tip} mode={mode} />
                ))}
              </ul>
              {transportHref ? (
                <Link href={transportHref} className={styles.link}>
                  Find transport and shared trips
                </Link>
              ) : signInHref ? (
                <Link href={signInHref} className={styles.link}>
                  Sign in to request transport or list your produce
                </Link>
              ) : null}
            </section>
          ) : null}
        </div>

        <section className={styles.costs} aria-labelledby="net-price-costs">
          <h3 id="net-price-costs">Costs, as you expect them</h3>
          <div className={styles.fields}>
            {COST_FIELDS.map((field) => (
              <label className="form-field" key={field.key}>
                <span className="form-label">{field.label}</span>
                <span className={styles.withUnit}>
                  <input
                    className="form-control"
                    type="number"
                    min="0"
                    step="any"
                    inputMode="decimal"
                    value={fields[field.key]}
                    onChange={(event) => setField(field.key, event.target.value)}
                  />
                  <span className={styles.unit}>{field.unit}</span>
                </span>
              </label>
            ))}
            <label className={`${styles.check} ${styles.wide}`}>
              <input
                type="checkbox"
                checked={returnCharged}
                onChange={(event) => setReturnCharged(event.target.checked)}
              />
              <span>The vehicle is paid for the way back as well</span>
            </label>
          </div>
          <p className={styles.note}>
            The starting values are general assumptions made by Farmess, not rates published by this
            mandi. Fees and commission differ by state and by crop, so change them to what you are
            actually charged.
          </p>
          <button className="button button-secondary" type="button" onClick={reset}>
            Reset to starting values
          </button>
        </section>

        <section className={styles.compare} aria-labelledby="net-price-compare">
          <h3 id="net-price-compare">The same load at the other mandis</h3>
          <p className={styles.note}>
            {selling
              ? "Ranked by what is left per quintal after costs, with the same quantity and costs as above. Only the price and the distance change."
              : "Ranked by what a quintal costs after every charge, with the same quantity and costs as above. Only the price and the distance change."}
          </p>
          <ol className={styles.rows}>
            {visible.map((estimate) => {
              const isChosen = estimate.key === chosen.key;
              const difference = estimate.perQuintal - chosen.perQuintal;
              return (
                <li
                  key={estimate.key}
                  className={isChosen ? `${styles.row} ${styles.rowChosen}` : styles.row}
                >
                  <div className={styles.rowName}>
                    <strong>{estimate.market}</strong>
                    <span>
                      {estimate.district}
                      {" · "}
                      {distanceText(estimate)}
                    </span>
                    <span className={styles.tags}>
                      {best && estimate.key === best.key ? (
                        <span className={styles.best}>
                          {selling ? "Best after costs" : "Lowest cost"}
                        </span>
                      ) : null}
                      {!estimate.complete ? (
                        <span className={styles.warn}>Transport not counted</span>
                      ) : null}
                    </span>
                  </div>
                  <div className={styles.cell}>
                    <span>Reported price</span>
                    <strong>{rupees(estimate.price)}</strong>
                  </div>
                  <div className={styles.cell}>
                    <span>Costs per quintal</span>
                    <strong>{rupees(estimate.totalCosts / assumptions.quantity)}</strong>
                  </div>
                  <div className={styles.cell}>
                    <span>{selling ? "Left per quintal" : "Total cost per quintal"}</span>
                    <strong className={styles.net}>{rupees(estimate.perQuintal)}</strong>
                  </div>
                  <div className={styles.rowEnd}>
                    {isChosen ? (
                      <span className={styles.current}>This mandi</span>
                    ) : (
                      <>
                        <span className={styles.difference}>
                          {difference === 0
                            ? "The same per quintal"
                            : difference > 0
                              ? `${rupees(difference)} more per quintal`
                              : `${rupees(-difference)} less per quintal`}
                        </span>
                        <button
                          className="button button-secondary"
                          type="button"
                          onClick={() => onSelect(estimate.key)}
                        >
                          Look at this mandi
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          {ranked.length > SHOWN ? (
            <button
              className="button button-secondary"
              type="button"
              onClick={() => setShowAll(!showAll)}
            >
              {showAll ? "Show fewer mandis" : `Show all ${ranked.length} mandis`}
            </button>
          ) : null}
          <p className={styles.note}>
            Reported prices are what each mandi recorded on that day. They are not a promise of the
            price on the day you trade, and your real costs may differ. Distances are approximate,
            between district centres.
          </p>
        </section>
      </div>
    </div>
  );
}

export function NetPriceWindow({
  open,
  onClose,
  ...body
}: {
  open: boolean;
  onClose: () => void;
  crop: string;
  mandis: readonly ListedMandi[];
  selectedKey: string;
  onSelect: (key: string) => void;
  defaultMode: TradeMode;
  /** Where a member finds transport; left out for a visitor. */
  transportHref?: string;
  /** Where a visitor signs in; left out for a member. */
  signInHref?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="net-price-title"
      onClose={onClose}
      onClick={(event) => {
        // A click on the dimmed area around the window closes it.
        if (event.target === dialog.current) onClose();
      }}
    >
      {/* Only drawn while open, so saved figures are read in the browser, never on the server. */}
      {open ? <WindowBody {...body} onClose={onClose} /> : null}
    </dialog>
  );
}
