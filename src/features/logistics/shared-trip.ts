/**
 * Shared transport: several farmers send produce on the same vehicle on the
 * same day and split what the trip costs.
 *
 * A "trip" is one transport listing on one date. Every open request (waiting
 * or accepted) for that listing and date travels together. Nothing here books
 * a vehicle or moves money: it works out how full the vehicle would be and
 * what each farmer's part of the price comes to, so both sides can see it
 * before the operator accepts.
 */

export const KG_PER_UNIT = { kg: 1, quintal: 100, tonne: 1000 } as const;

export type WeightUnit = keyof typeof KG_PER_UNIT;

/** A quantity in kilograms, or null when the quantity or unit is missing or not usable. */
export function toKg(
  quantity: number | string | null | undefined,
  unit: string | null | undefined,
): number | null {
  const amount = typeof quantity === "string" ? Number(quantity) : quantity;
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) return null;
  if (!unit || !(unit in KG_PER_UNIT)) return null;
  return amount * KG_PER_UNIT[unit as WeightUnit];
}

/** "7 quintal", "450 kg", "1.2 tonne": the unit a farmer would say it in. */
export function weightLabel(kg: number): string {
  const round = (value: number) => String(Math.round(value * 100) / 100);
  if (kg >= 10_000) return `${round(kg / 1000)} tonne`;
  if (kg >= 100) return `${round(kg / 100)} quintal`;
  return `${round(kg)} kg`;
}

/**
 * How full one trip is, as counts only. This is all a farmer is told about the
 * other farmers on a trip: how many, and how much weight in total.
 */
export type TripLoad = {
  listingId: string;
  /** YYYY-MM-DD */
  date: string;
  /** Farmers with an open request (waiting or accepted). */
  farmers: number;
  acceptedFarmers: number;
  /** Total weight of open requests, kg. Requests without a quantity are not in it. */
  requestedKg: number;
  acceptedKg: number;
};

export type TripListing = {
  price_paise: number | null;
  rate_basis: string;
  capacity_quantity: number | null;
  capacity_unit: string | null;
};

/** True when the rate is one price for the whole vehicle, so sharing the trip shares the price. */
export function isWholeTripPrice(rateBasis: string): boolean {
  return rateBasis === "per_trip" || rateBasis === "fixed";
}

/**
 * Split one amount in proportion to weights. Every part is a whole number of
 * paise and the parts add up to the amount exactly (the paise left over by
 * rounding go to the largest remainders, the heavier load first on a tie).
 */
export function splitByWeight(totalPaise: number, weightsKg: readonly number[]): number[] {
  if (!Number.isSafeInteger(totalPaise) || totalPaise < 0) {
    throw new Error("The amount to split must be a whole, non-negative number of paise.");
  }
  if (weightsKg.some((weight) => !Number.isFinite(weight) || weight <= 0)) {
    throw new Error("Every share needs a positive weight.");
  }
  const totalKg = weightsKg.reduce((sum, weight) => sum + weight, 0);
  if (weightsKg.length === 0 || totalKg <= 0) return [];
  const exact = weightsKg.map((weight) => (totalPaise * weight) / totalKg);
  const parts = exact.map((value) => Math.floor(value));
  let left = totalPaise - parts.reduce((sum, value) => sum + value, 0);
  const order = exact
    .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .sort(
      (a, b) =>
        b.remainder - a.remainder || weightsKg[b.index] - weightsKg[a.index] || a.index - b.index,
    );
  for (const { index } of order) {
    if (left <= 0) break;
    parts[index] += 1;
    left -= 1;
  }
  return parts;
}

export type TripShare = {
  mineKg: number;
  othersKg: number;
  otherFarmers: number;
  totalKg: number;
  /** The vehicle's stated capacity in kg, or null when the listing does not state one. */
  capacityKg: number | null;
  /** Capacity left once this load is on board; negative when it does not fit. */
  freeKg: number | null;
  fits: boolean | null;
  /** This farmer's part of the load, from 0 to 1. */
  weightShare: number;
  /**
   * trip_price: one price for the vehicle, split by weight.
   * by_weight: a price per kg, quintal or tonne, so each farmer pays for their own load.
   * per_km: a price per kilometre for the vehicle, split by weight (the distance is not known here).
   * no_figure: the operator quotes a price, or none is listed.
   */
  basis: "trip_price" | "by_weight" | "per_km" | "no_figure";
  /** What this farmer would pay in paise (per km for the per_km basis); null when there is no figure. */
  costPaise: number | null;
  /** The same figure if this farmer travelled alone. */
  aloneCostPaise: number | null;
};

/**
 * One farmer's part of a trip shared with others.
 * `others` is the open load from other farmers on the same listing and date.
 */
export function tripShare(
  listing: TripListing,
  mineKg: number,
  others: { kg: number; farmers: number } = { kg: 0, farmers: 0 },
): TripShare {
  if (!Number.isFinite(mineKg) || mineKg <= 0) {
    throw new Error("A positive load is needed to work out a share.");
  }
  const othersKg = Number.isFinite(others.kg) && others.kg > 0 ? others.kg : 0;
  const otherFarmers = othersKg > 0 ? Math.max(1, Math.trunc(others.farmers)) : 0;
  const totalKg = mineKg + othersKg;
  const capacityKg = toKg(listing.capacity_quantity, listing.capacity_unit);
  const freeKg = capacityKg === null ? null : capacityKg - totalKg;
  const weightShare = mineKg / totalKg;
  const price =
    typeof listing.price_paise === "number" && Number.isSafeInteger(listing.price_paise)
      ? listing.price_paise
      : null;

  let basis: TripShare["basis"] = "no_figure";
  let costPaise: number | null = null;
  let aloneCostPaise: number | null = null;
  if (price !== null && price >= 0) {
    if (isWholeTripPrice(listing.rate_basis)) {
      basis = "trip_price";
      aloneCostPaise = price;
      costPaise = othersKg > 0 ? splitByWeight(price, [mineKg, othersKg])[0] : price;
    } else if (
      listing.rate_basis === "per_kg" ||
      listing.rate_basis === "per_quintal" ||
      listing.rate_basis === "per_tonne"
    ) {
      basis = "by_weight";
      const perKg = price / KG_PER_UNIT[listing.rate_basis.replace("per_", "") as WeightUnit];
      costPaise = Math.round(perKg * mineKg);
      aloneCostPaise = costPaise;
    } else if (listing.rate_basis === "per_km") {
      basis = "per_km";
      aloneCostPaise = price;
      costPaise = othersKg > 0 ? splitByWeight(price, [mineKg, othersKg])[0] : price;
    }
  }

  return {
    mineKg,
    othersKg,
    otherFarmers,
    totalKg,
    capacityKg,
    freeKg,
    fits: freeKg === null ? null : freeKg >= 0,
    weightShare,
    basis,
    costPaise,
    aloneCostPaise,
  };
}

export type TripRequest = {
  id: string;
  listing_id: string;
  requested_date: string | null;
  requested_quantity: number | null;
  unit: string | null;
  status: string;
};

export type Trip<R extends TripRequest> = {
  listingId: string;
  date: string;
  /** Open requests on this trip, in the order given. */
  requests: R[];
  /** Weight of open requests that state a quantity, kg. */
  requestedKg: number;
  acceptedKg: number;
  /** Open requests that state no quantity: their load is not in the totals. */
  withoutQuantity: number;
};

const OPEN = new Set(["pending", "accepted"]);

/**
 * Open requests grouped into trips (one listing, one date), earliest date
 * first. Requests with no date belong to no trip.
 */
export function groupTrips<R extends TripRequest>(requests: readonly R[]): Trip<R>[] {
  const trips = new Map<string, Trip<R>>();
  for (const request of requests) {
    if (!OPEN.has(request.status) || !request.requested_date) continue;
    const key = `${request.listing_id}|${request.requested_date}`;
    const trip = trips.get(key) ?? {
      listingId: request.listing_id,
      date: request.requested_date,
      requests: [],
      requestedKg: 0,
      acceptedKg: 0,
      withoutQuantity: 0,
    };
    const kg = toKg(request.requested_quantity, request.unit);
    trip.requests.push(request);
    if (kg === null) trip.withoutQuantity += 1;
    else {
      trip.requestedKg += kg;
      if (request.status === "accepted") trip.acceptedKg += kg;
    }
    trips.set(key, trip);
  }
  return [...trips.values()].sort(
    (a, b) => a.date.localeCompare(b.date) || a.listingId.localeCompare(b.listingId),
  );
}

/**
 * Each open request's part of a whole-trip price, keyed by request id. Only
 * requests that state a quantity get a part; with a rate that is not one price
 * for the vehicle the result is empty.
 */
export function tripPriceParts<R extends TripRequest>(
  trip: Trip<R>,
  listing: Pick<TripListing, "price_paise" | "rate_basis">,
): Map<string, number> {
  const parts = new Map<string, number>();
  const price = listing.price_paise;
  if (price === null || !Number.isSafeInteger(price) || price < 0) return parts;
  if (!isWholeTripPrice(listing.rate_basis)) return parts;
  const weighed = trip.requests
    .map((request) => ({ id: request.id, kg: toKg(request.requested_quantity, request.unit) }))
    .filter((entry): entry is { id: string; kg: number } => entry.kg !== null);
  const split = splitByWeight(
    price,
    weighed.map((entry) => entry.kg),
  );
  weighed.forEach((entry, index) => parts.set(entry.id, split[index]));
  return parts;
}

/**
 * Whether one more request can be accepted on its trip without going over the
 * vehicle's stated capacity. Unknown capacity or quantity never blocks: the
 * operator decides.
 */
export function canAcceptOnTrip(
  listing: Pick<TripListing, "capacity_quantity" | "capacity_unit">,
  acceptedKg: number,
  request: Pick<TripRequest, "requested_quantity" | "unit">,
): { ok: true } | { ok: false; capacityKg: number; acceptedKg: number; requestKg: number } {
  const capacityKg = toKg(listing.capacity_quantity, listing.capacity_unit);
  const requestKg = toKg(request.requested_quantity, request.unit);
  if (capacityKg === null || requestKg === null) return { ok: true };
  // A hundredth of a kg of slack, so 12.5 + 12.5 quintal fits a 25 quintal vehicle exactly.
  return acceptedKg + requestKg <= capacityKg + 0.01
    ? { ok: true }
    : { ok: false, capacityKg, acceptedKg, requestKg };
}
