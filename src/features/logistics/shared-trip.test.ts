import assert from "node:assert/strict";
import test from "node:test";

import {
  canAcceptOnTrip,
  groupTrips,
  splitByWeight,
  toKg,
  tripPriceParts,
  tripShare,
  weightLabel,
  type TripRequest,
} from "./shared-trip.ts";

const tractor = {
  price_paise: 200_000, // ₹2,000 for the trip
  rate_basis: "per_trip",
  capacity_quantity: 25,
  capacity_unit: "quintal",
};

function request(
  id: string,
  quantity: number | null,
  status = "pending",
  date: string | null = "2026-12-06",
  listing = "L1",
): TripRequest {
  return {
    id,
    listing_id: listing,
    requested_date: date,
    requested_quantity: quantity,
    unit: quantity === null ? null : "quintal",
    status,
  };
}

test("quantities are compared in kilograms", () => {
  assert.equal(toKg(7, "quintal"), 700);
  assert.equal(toKg("1.5", "tonne"), 1500);
  assert.equal(toKg(40, "kg"), 40);
  assert.equal(toKg(0, "kg"), null);
  assert.equal(toKg(5, "bags"), null);
  assert.equal(toKg(null, "kg"), null);
  assert.equal(weightLabel(700), "7 quintal");
  assert.equal(weightLabel(40), "40 kg");
  assert.equal(weightLabel(12_500), "12.5 tonne");
});

test("a trip price is split by weight and the parts add up exactly", () => {
  assert.deepEqual(splitByWeight(200_000, [700, 700, 700]), [66_667, 66_667, 66_666]);
  assert.deepEqual(splitByWeight(200_000, [1000, 500]), [133_333, 66_667]);
  assert.deepEqual(splitByWeight(100, [1]), [100]);
  for (const weights of [
    [700, 400, 300],
    [1, 2, 3, 4, 5, 6, 7],
    [333, 333, 334],
  ]) {
    const parts = splitByWeight(123_457, weights);
    assert.equal(
      parts.reduce((sum, part) => sum + part, 0),
      123_457,
    );
    assert.ok(parts.every((part) => Number.isInteger(part) && part >= 0));
  }
  assert.throws(() => splitByWeight(100.5, [1]));
  assert.throws(() => splitByWeight(100, [1, 0]));
});

test("travelling alone costs the whole trip price", () => {
  const share = tripShare(tractor, 700);
  assert.equal(share.basis, "trip_price");
  assert.equal(share.costPaise, 200_000);
  assert.equal(share.aloneCostPaise, 200_000);
  assert.equal(share.otherFarmers, 0);
  assert.equal(share.freeKg, 1800);
  assert.equal(share.fits, true);
});

test("joining a trip brings the price down for everyone", () => {
  // Two farmers have asked for 14 quintal; a third adds 7 quintal.
  const share = tripShare(tractor, 700, { kg: 1400, farmers: 2 });
  assert.equal(share.totalKg, 2100);
  assert.equal(share.otherFarmers, 2);
  assert.equal(Math.round(share.weightShare * 1000), 333);
  assert.equal(share.costPaise, 66_667); // about ₹667 instead of ₹2,000
  assert.equal(share.freeKg, 400);
  assert.equal(share.fits, true);
});

test("a load that does not fit is said to not fit", () => {
  const share = tripShare(tractor, 1500, { kg: 1400, farmers: 2 });
  assert.equal(share.fits, false);
  assert.equal(share.freeKg, -400);
  // Without a stated capacity nothing is claimed either way.
  const unknown = tripShare({ ...tractor, capacity_quantity: null }, 1500);
  assert.equal(unknown.fits, null);
  assert.equal(unknown.capacityKg, null);
});

test("a price per quintal is paid on one's own load, shared or not", () => {
  const listing = { ...tractor, price_paise: 4_000, rate_basis: "per_quintal" };
  const alone = tripShare(listing, 700);
  const shared = tripShare(listing, 700, { kg: 1400, farmers: 2 });
  assert.equal(alone.basis, "by_weight");
  assert.equal(alone.costPaise, 28_000); // 7 quintal at ₹40
  assert.equal(shared.costPaise, 28_000);
  assert.equal(
    tripShare({ ...listing, rate_basis: "per_kg", price_paise: 50 }, 700).costPaise,
    35_000,
  );
  assert.equal(
    tripShare({ ...listing, rate_basis: "per_tonne", price_paise: 60_000 }, 700).costPaise,
    42_000,
  );
});

test("a per-km rate is shared by weight and a quoted price gives no figure", () => {
  const perKm = tripShare({ ...tractor, rate_basis: "per_km", price_paise: 3_000 }, 500, {
    kg: 1000,
    farmers: 1,
  });
  assert.equal(perKm.basis, "per_km");
  assert.equal(perKm.costPaise, 1_000); // ₹10 of the ₹30 a km
  assert.equal(perKm.aloneCostPaise, 3_000);
  const quote = tripShare({ ...tractor, rate_basis: "quote_required", price_paise: null }, 500);
  assert.equal(quote.basis, "no_figure");
  assert.equal(quote.costPaise, null);
  assert.throws(() => tripShare(tractor, 0));
});

test("open requests are grouped into trips by listing and date", () => {
  const trips = groupTrips([
    request("a", 7),
    request("b", 5, "accepted"),
    request("c", 4, "declined"),
    request("d", null),
    request("e", 6, "pending", "2026-12-05"),
    request("f", 3, "pending", null),
    request("g", 2, "pending", "2026-12-06", "L2"),
    request("h", 9, "cancelled"),
  ]);
  assert.deepEqual(
    trips.map((trip) => [trip.listingId, trip.date, trip.requests.map((r) => r.id).join("")]),
    [
      ["L1", "2026-12-05", "e"],
      ["L1", "2026-12-06", "abd"],
      ["L2", "2026-12-06", "g"],
    ],
  );
  const shared = trips[1];
  assert.equal(shared.requestedKg, 1200);
  assert.equal(shared.acceptedKg, 500);
  assert.equal(shared.withoutQuantity, 1);
});

test("each farmer's part of the trip price is listed for the operator", () => {
  const [trip] = groupTrips([request("a", 7), request("b", 7, "accepted"), request("c", null)]);
  const parts = tripPriceParts(trip, tractor);
  assert.deepEqual(
    [...parts.entries()],
    [
      ["a", 100_000],
      ["b", 100_000],
    ],
  );
  // A rate per quintal is not one price to split.
  assert.equal(tripPriceParts(trip, { price_paise: 4_000, rate_basis: "per_quintal" }).size, 0);
  assert.equal(tripPriceParts(trip, { price_paise: null, rate_basis: "per_trip" }).size, 0);
});

test("accepting stops at the vehicle's stated capacity", () => {
  assert.deepEqual(canAcceptOnTrip(tractor, 1250, { requested_quantity: 12.5, unit: "quintal" }), {
    ok: true,
  });
  const over = canAcceptOnTrip(tractor, 2000, { requested_quantity: 7, unit: "quintal" });
  assert.equal(over.ok, false);
  if (!over.ok) {
    assert.equal(over.capacityKg, 2500);
    assert.equal(over.requestKg, 700);
  }
  // Unknown capacity or quantity: the operator decides.
  assert.equal(
    canAcceptOnTrip({ capacity_quantity: null, capacity_unit: null }, 9000, {
      requested_quantity: 7,
      unit: "quintal",
    }).ok,
    true,
  );
  assert.equal(canAcceptOnTrip(tractor, 2400, { requested_quantity: null, unit: null }).ok, true);
});
