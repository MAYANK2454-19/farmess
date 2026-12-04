/**
 * What is left after costs when a load is sold at a mandi, or what a load
 * costs in all when it is bought there, worked out the same way for every
 * mandi on the price index so that they can be compared.
 *
 * The prices are the reported mandi prices. Every cost is an assumption the
 * person can change: the starting values below are general figures chosen by
 * Farmess so that the comparison shows something useful at once. They are not
 * rates published by any mandi, and the result is always called approximate.
 */

export type TradeMode = "sell" | "buy";
export type PriceBasis = "modal" | "lowest" | "highest";

export type CostAssumptions = {
  /** Quintals in the load. */
  quantity: number;
  priceBasis: PriceBasis;
  /** Vehicle hire in rupees per km. */
  vehicleRatePerKm: number;
  /** Quintals one vehicle carries; a larger load needs more trips. */
  vehicleLoad: number;
  /** True when the vehicle is paid for the way back as well. */
  returnCharged: boolean;
  /** Distance assumed to a mandi in the person's own district, in km. */
  localDistanceKm: number;
  /** Loading and unloading, rupees per quintal. */
  loadingPerQuintal: number;
  /** Bags, crates and other packing, rupees per quintal. */
  packingPerQuintal: number;
  /** Market fee, percent of the sale value. */
  marketFeePercent: number;
  /** Commission agent's charge, percent of the sale value. */
  commissionPercent: number;
  /** Weighing and any other charge at the mandi, rupees per quintal. */
  otherPerQuintal: number;
  /** Share of the load lost in weight or quality on the way, percent. */
  lossPercent: number;
};

/** Starting values: general assumptions, to be replaced with what the person actually pays. */
export const DEFAULT_ASSUMPTIONS: CostAssumptions = {
  quantity: 10,
  priceBasis: "modal",
  vehicleRatePerKm: 20,
  vehicleLoad: 12,
  returnCharged: true,
  localDistanceKm: 15,
  loadingPerQuintal: 20,
  packingPerQuintal: 20,
  marketFeePercent: 1,
  commissionPercent: 2,
  otherPerQuintal: 5,
  lossPercent: 2,
};

const LIMITS: Record<
  Exclude<keyof CostAssumptions, "priceBasis" | "returnCharged">,
  [number, number]
> = {
  quantity: [0.1, 100_000],
  vehicleRatePerKm: [0, 1_000],
  vehicleLoad: [1, 1_000],
  localDistanceKm: [0, 500],
  loadingPerQuintal: [0, 10_000],
  packingPerQuintal: [0, 10_000],
  marketFeePercent: [0, 50],
  commissionPercent: [0, 50],
  otherPerQuintal: [0, 10_000],
  lossPercent: [0, 50],
};

/** Keep every assumption inside a sensible range; anything unreadable falls back to the starting value. */
export function cleanAssumptions(
  input: Partial<CostAssumptions> | null | undefined,
): CostAssumptions {
  const out: CostAssumptions = { ...DEFAULT_ASSUMPTIONS };
  if (!input || typeof input !== "object") return out;
  for (const [key, [min, max]] of Object.entries(LIMITS) as [
    keyof typeof LIMITS,
    [number, number],
  ][]) {
    const value = Number(input[key]);
    if (Number.isFinite(value)) out[key] = Math.min(max, Math.max(min, value));
  }
  if (input.priceBasis === "lowest" || input.priceBasis === "highest") {
    out.priceBasis = input.priceBasis;
  }
  if (typeof input.returnCharged === "boolean") out.returnCharged = input.returnCharged;
  return out;
}

/** A mandi's latest reported prices, as the price index lists them. */
export type MandiQuote = {
  key: string;
  market: string;
  district: string;
  date: string;
  lowest: number;
  modal: number;
  highest: number;
  /** Approximate road distance in km; null when not known. */
  distanceKm: number | null;
  sameDistrict: boolean;
};

export const COST_IDS = [
  "transport",
  "loading",
  "packing",
  "marketFee",
  "commission",
  "other",
  "loss",
] as const;
export type CostId = (typeof COST_IDS)[number];

export type TradeEstimate = {
  key: string;
  market: string;
  district: string;
  date: string;
  /** Rupees per quintal, by the chosen price basis. */
  price: number;
  /** The one-way distance used for transport; null when none is known and transport is left out. */
  distanceKm: number | null;
  /** Where that distance came from. */
  distanceSource: "entered" | "estimate" | "own_district" | "unknown";
  trips: number;
  /** Price times quantity. */
  goodsValue: number;
  /** Rupees for the whole load, one entry per cost. */
  costs: Record<CostId, number>;
  totalCosts: number;
  /** Selling: what is left after costs. Buying: what the load costs in all. */
  total: number;
  /** The same per quintal of the load. */
  perQuintal: number;
  /** False when transport could not be included because the distance is not known. */
  complete: boolean;
};

const rupees = (value: number) => Math.round(value);

/**
 * Work out one mandi. `distanceKm` overrides the estimate (the person knows
 * the real distance); otherwise the estimate is used, or the own-district
 * assumption for a mandi in the person's district.
 */
export function estimateTrade(
  quote: MandiQuote,
  assumptions: CostAssumptions,
  mode: TradeMode,
  distanceKm?: number | null,
): TradeEstimate {
  const a = assumptions;
  const price =
    a.priceBasis === "lowest"
      ? quote.lowest
      : a.priceBasis === "highest"
        ? quote.highest
        : quote.modal;
  const entered = typeof distanceKm === "number" && Number.isFinite(distanceKm) && distanceKm >= 0;
  const distance = entered ? distanceKm : quote.sameDistrict ? a.localDistanceKm : quote.distanceKm;
  const distanceSource: TradeEstimate["distanceSource"] = entered
    ? "entered"
    : quote.sameDistrict
      ? "own_district"
      : quote.distanceKm !== null
        ? "estimate"
        : "unknown";

  const trips = Math.max(1, Math.ceil(a.quantity / a.vehicleLoad));
  const goodsValue = price * a.quantity;
  const loss = goodsValue * (a.lossPercent / 100);
  // A seller is charged on what is actually sold; a buyer on what is bought.
  const chargedValue = mode === "sell" ? goodsValue - loss : goodsValue;
  const costs: Record<CostId, number> = {
    transport:
      distance === null
        ? 0
        : rupees(trips * distance * a.vehicleRatePerKm * (a.returnCharged ? 2 : 1)),
    loading: rupees(a.loadingPerQuintal * a.quantity),
    packing: rupees(a.packingPerQuintal * a.quantity),
    marketFee: rupees(chargedValue * (a.marketFeePercent / 100)),
    commission: rupees(chargedValue * (a.commissionPercent / 100)),
    other: rupees(a.otherPerQuintal * a.quantity),
    loss: rupees(loss),
  };
  const totalCosts = COST_IDS.reduce((sum, id) => sum + costs[id], 0);
  const total = mode === "sell" ? rupees(goodsValue) - totalCosts : rupees(goodsValue) + totalCosts;
  return {
    key: quote.key,
    market: quote.market,
    district: quote.district,
    date: quote.date,
    price,
    distanceKm: distance,
    distanceSource,
    trips,
    goodsValue: rupees(goodsValue),
    costs,
    totalCosts,
    total,
    perQuintal: rupees(total / a.quantity),
    complete: distance !== null,
  };
}

/**
 * Every mandi worked out and ordered best first: the most left per quintal for
 * a seller, the least paid per quintal for a buyer. Mandis whose distance is
 * not known come last, since their transport is not counted.
 */
export function compareTrades(
  quotes: readonly MandiQuote[],
  assumptions: CostAssumptions,
  mode: TradeMode,
  distances: Readonly<Record<string, number>> = {},
): TradeEstimate[] {
  return quotes
    .map((quote) => estimateTrade(quote, assumptions, mode, distances[quote.key]))
    .sort((a, b) => {
      if (a.complete !== b.complete) return a.complete ? -1 : 1;
      const better = mode === "sell" ? b.perQuintal - a.perQuintal : a.perQuintal - b.perQuintal;
      return better || a.market.localeCompare(b.market, "en-IN");
    });
}

export type CostTip =
  | {
      kind: "share_vehicle";
      /** How full the hired vehicles are with this load, in percent. */
      fillPercent: number;
      transport: number;
      /** Transport if only the used share of the vehicle is paid for. */
      sharedTransport: number;
    }
  | {
      kind: "better_mandi";
      market: string;
      district: string;
      /** Rupees per quintal better than the mandi being looked at. */
      gainPerQuintal: number;
      gainTotal: number;
    }
  | {
      kind: "grading";
      /** Highest reported price above the usual price, rupees per quintal. */
      gapPerQuintal: number;
    }
  | {
      kind: "loss";
      /** What each percent of the load lost costs, in rupees. */
      perPercent: number;
    };

/**
 * Ways to keep more (or pay less) for the mandi being looked at, each worked
 * out from the same figures as the estimate itself. At most one of each kind.
 */
export function costTips(
  chosen: TradeEstimate,
  quote: MandiQuote,
  ranked: readonly TradeEstimate[],
  assumptions: CostAssumptions,
  mode: TradeMode,
): CostTip[] {
  const tips: CostTip[] = [];
  const a = assumptions;

  const best = ranked.find((estimate) => estimate.complete);
  if (best && chosen.complete && best.key !== chosen.key) {
    const gain =
      mode === "sell" ? best.perQuintal - chosen.perQuintal : chosen.perQuintal - best.perQuintal;
    if (gain > 0) {
      tips.push({
        kind: "better_mandi",
        market: best.market,
        district: best.district,
        gainPerQuintal: gain,
        gainTotal: rupees(gain * a.quantity),
      });
    }
  }

  const capacity = chosen.trips * a.vehicleLoad;
  const fill = a.quantity / capacity;
  if (chosen.costs.transport > 0 && fill < 0.75) {
    tips.push({
      kind: "share_vehicle",
      fillPercent: Math.round(fill * 100),
      transport: chosen.costs.transport,
      sharedTransport: rupees(chosen.costs.transport * fill),
    });
  }

  if (mode === "sell" && a.priceBasis === "modal") {
    const gap = quote.highest - quote.modal;
    if (quote.modal > 0 && gap / quote.modal >= 0.05) {
      tips.push({ kind: "grading", gapPerQuintal: rupees(gap) });
    }
  }

  if (a.lossPercent > 0 && chosen.goodsValue > 0) {
    tips.push({ kind: "loss", perPercent: rupees(chosen.goodsValue / 100) });
  }
  return tips;
}
