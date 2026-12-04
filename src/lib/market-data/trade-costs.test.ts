import assert from "node:assert/strict";
import test from "node:test";

import {
  cleanAssumptions,
  compareTrades,
  costTips,
  DEFAULT_ASSUMPTIONS,
  estimateTrade,
  type CostAssumptions,
  type MandiQuote,
} from "./trade-costs.ts";

const quote = (extra: Partial<MandiQuote> = {}): MandiQuote => ({
  key: "jammu|nrwl",
  market: "Narwal",
  district: "Jammu",
  date: "2026-12-03",
  lowest: 800,
  modal: 1000,
  highest: 1200,
  distanceKm: 50,
  sameDistrict: false,
  ...extra,
});

const plain: CostAssumptions = {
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

test("a seller keeps the sale value less every cost", () => {
  const estimate = estimateTrade(quote(), plain, "sell");
  assert.equal(estimate.goodsValue, 10_000);
  assert.deepEqual(estimate.costs, {
    transport: 2_000, // one trip, 50 km there and back at 20 a km
    loading: 200,
    packing: 200,
    marketFee: 98, // 1% of what is actually sold (10,000 less the 2% lost)
    commission: 196,
    other: 50,
    loss: 200,
  });
  assert.equal(estimate.totalCosts, 2_944);
  assert.equal(estimate.total, 7_056);
  assert.equal(estimate.perQuintal, 706);
  assert.deepEqual(
    [estimate.trips, estimate.complete, estimate.distanceSource],
    [1, true, "estimate"],
  );
});

test("a buyer pays the price plus every cost", () => {
  const estimate = estimateTrade(quote(), plain, "buy");
  // A buyer is charged the fee and commission on everything bought.
  assert.deepEqual([estimate.costs.marketFee, estimate.costs.commission], [100, 200]);
  assert.equal(estimate.total, 10_000 + 2_000 + 200 + 200 + 100 + 200 + 50 + 200);
  assert.equal(estimate.perQuintal, 1_295);
});

test("the price can be the lowest or the highest reported instead of the usual one", () => {
  assert.equal(estimateTrade(quote(), { ...plain, priceBasis: "lowest" }, "sell").price, 800);
  assert.equal(estimateTrade(quote(), { ...plain, priceBasis: "highest" }, "sell").price, 1200);
});

test("a load larger than the vehicle needs more trips, and one way only costs half", () => {
  const big = estimateTrade(quote(), { ...plain, quantity: 30 }, "sell");
  assert.equal(big.trips, 3);
  assert.equal(big.costs.transport, 3 * 50 * 20 * 2);
  const oneWay = estimateTrade(quote(), { ...plain, returnCharged: false }, "sell");
  assert.equal(oneWay.costs.transport, 1_000);
});

test("the distance is the one entered, else the own-district assumption, else the estimate", () => {
  const own = estimateTrade(quote({ sameDistrict: true, distanceKm: null }), plain, "sell");
  assert.deepEqual(
    [own.distanceKm, own.distanceSource, own.costs.transport],
    [15, "own_district", 600],
  );
  const entered = estimateTrade(quote(), plain, "sell", 80);
  assert.deepEqual([entered.distanceKm, entered.distanceSource], [80, "entered"]);
  const unknown = estimateTrade(quote({ distanceKm: null }), plain, "sell");
  assert.deepEqual(
    [unknown.distanceKm, unknown.distanceSource, unknown.costs.transport, unknown.complete],
    [null, "unknown", 0, false],
  );
});

test("mandis are ranked by what is left per quintal, with unknown distances last", () => {
  const quotes = [
    quote({ key: "a", market: "Near, lower price", modal: 1000, distanceKm: 10 }),
    quote({ key: "b", market: "Far, higher price", modal: 1150, distanceKm: 120 }),
    quote({ key: "c", market: "No distance", modal: 2000, distanceKm: null }),
  ];
  const selling = compareTrades(quotes, plain, "sell");
  assert.deepEqual(
    selling.map((estimate) => estimate.key),
    ["a", "b", "c"],
  );
  assert.ok(
    selling[0].perQuintal > selling[1].perQuintal,
    "the higher price does not pay for the trip",
  );
  // A buyer wants the least paid per quintal.
  const buying = compareTrades(quotes, plain, "buy");
  assert.equal(buying[0].key, "a");
  // An entered distance replaces the estimate for that mandi only.
  const withDistance = compareTrades(quotes, plain, "sell", { b: 10 });
  assert.equal(withDistance[0].key, "b");
});

test("tips are worked out from the same figures", () => {
  const quotes = [
    quote({ key: "here", market: "Here", modal: 1000, highest: 1200, distanceKm: 100 }),
    quote({ key: "there", market: "There", district: "Kathua", modal: 1000, distanceKm: 10 }),
  ];
  const assumptions = { ...plain, quantity: 6 };
  const ranked = compareTrades(quotes, assumptions, "sell");
  const here = ranked.find((estimate) => estimate.key === "here");
  assert.ok(here);
  const tips = costTips(here, quotes[0], ranked, assumptions, "sell");
  assert.deepEqual(
    tips.map((tip) => tip.kind),
    ["better_mandi", "share_vehicle", "grading", "loss"],
  );
  const better = tips[0];
  assert.ok(better.kind === "better_mandi" && better.market === "There");
  // 90 km less each way at 20 a km, both ways, over 6 quintals.
  assert.ok(
    better.kind === "better_mandi" && better.gainPerQuintal === 600 && better.gainTotal === 3_600,
  );
  const share = tips[1];
  assert.ok(share.kind === "share_vehicle" && share.fillPercent === 50);
  assert.ok(share.kind === "share_vehicle" && share.sharedTransport === share.transport / 2);
  const grading = tips[2];
  assert.ok(grading.kind === "grading" && grading.gapPerQuintal === 200);
  const loss = tips[3];
  assert.ok(loss.kind === "loss" && loss.perPercent === 60);

  // The best mandi has no better one to point to, and a full vehicle needs no sharing.
  const best = ranked[0];
  const none = costTips(best, quotes[1], ranked, { ...plain, quantity: 12, lossPercent: 0 }, "buy");
  assert.deepEqual(none, []);
});

test("assumptions are kept inside sensible ranges", () => {
  assert.deepEqual(cleanAssumptions(null), DEFAULT_ASSUMPTIONS);
  const cleaned = cleanAssumptions({
    quantity: -5,
    vehicleLoad: 0,
    commissionPercent: 90,
    lossPercent: Number.NaN,
    priceBasis: "highest",
    returnCharged: false,
  });
  assert.equal(cleaned.quantity, 0.1);
  assert.equal(cleaned.vehicleLoad, 1);
  assert.equal(cleaned.commissionPercent, 50);
  assert.equal(cleaned.lossPercent, DEFAULT_ASSUMPTIONS.lossPercent);
  assert.equal(cleaned.priceBasis, "highest");
  assert.equal(cleaned.returnCharged, false);
});
