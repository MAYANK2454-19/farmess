import assert from "node:assert/strict";
import test from "node:test";

import {
  dailySeries,
  forecastPrices,
  MINIMUM_REPORTS,
  prepareReports,
  splitRuns,
  typicalStepDays,
  type PricePoint,
} from "./price-forecast.ts";

function series(count: number, price: (i: number) => number, start = "2026-06-01"): PricePoint[] {
  const base = new Date(`${start}T00:00:00.000Z`).getTime();
  return Array.from({ length: count }, (_, i) => ({
    date: new Date(base + i * 86_400_000).toISOString().slice(0, 10),
    price: price(i),
  }));
}

test("one price per date: median across varieties, invalid rows dropped", () => {
  const out = dailySeries([
    { date: "2026-11-02", price: 1200 },
    { date: "2026-11-01", price: 1000 },
    { date: "2026-11-01", price: 1400 },
    { date: "2026-11-01", price: 1100 },
    { date: "2026-11-03", price: 0 },
    { date: "bad", price: 900 },
  ]);
  assert.deepEqual(out, [
    { date: "2026-11-01", price: 1100 },
    { date: "2026-11-02", price: 1200 },
  ]);
});

test("too little history returns insufficient_history, never a made-up price", () => {
  const result = forecastPrices(
    series(MINIMUM_REPORTS - 1, () => 1000),
    new Date("2026-07-15"),
  );
  assert.equal(result.status, "insufficient_history");
});

test("a steady trend is forecast and beats the persistence baseline", () => {
  const points = series(120, (i) => 1000 + i * 10);
  const now = new Date("2026-09-29T12:00:00Z");
  const result = forecastPrices(points, now);
  assert.equal(result.status, "forecast");
  if (result.status !== "forecast") return;
  assert.ok(result.backtest.modelMae < result.backtest.baselineMae);
  assert.equal(result.points.length, 7);
  assert.equal(result.points[0].date, "2026-09-29");
  assert.ok(
    result.points[0].price > 2190,
    `expected rising forecast, got ${result.points[0].price}`,
  );
  for (const point of result.points)
    assert.ok(point.low <= point.price && point.price <= point.high);
  assert.ok(result.trend.change30dPercent !== null && result.trend.change30dPercent > 0);
});

test("old data is reported as a trend only", () => {
  const points = series(120, (i) => 1000 + i * 10);
  const result = forecastPrices(points, new Date("2027-03-01T00:00:00Z"));
  assert.equal(result.status, "trend_only");
  if (result.status === "trend_only") assert.equal(result.reason, "stale");
});

test("a forecast is not shown once every date it covers has passed", () => {
  // Daily reports to 28 September: the forecast covers 29 September to 5 October.
  const points = series(120, (i) => 1000 + i * 10);
  const onLastDate = forecastPrices(points, new Date("2026-10-05T10:00:00Z"));
  assert.equal(onLastDate.status, "forecast");
  const dayAfter = forecastPrices(points, new Date("2026-10-06T10:00:00Z"));
  assert.equal(dayAfter.status, "trend_only");
  if (dayAfter.status === "trend_only") {
    assert.equal(dayAfter.reason, "stale");
    // What was tested is still reported, so the page can say how the model did.
    assert.ok(dayAfter.backtest);
  }
});

test("a mandi that reports every third day keeps its forecast for longer", () => {
  const base = new Date("2026-06-01T00:00:00.000Z").getTime();
  const points = Array.from({ length: 80 }, (_, i) => ({
    date: new Date(base + i * 3 * 86_400_000).toISOString().slice(0, 10),
    price: 1000 + i * 10,
  }));
  // Last report 24 January 2027; the 7 forecast dates run to 14 February.
  const tenDaysOn = forecastPrices(points, new Date("2027-02-03T00:00:00Z"));
  assert.equal(tenDaysOn.status, "forecast");
  if (tenDaysOn.status === "forecast") {
    assert.deepEqual(tenDaysOn.points.map((point) => point.date).slice(0, 2), [
      "2027-01-27",
      "2027-01-30",
    ]);
  }
  // More than 14 days without a report is out of date whatever the rhythm.
  const fifteenDaysOn = forecastPrices(points, new Date("2027-02-08T00:00:00Z"));
  assert.equal(fifteenDaysOn.status, "trend_only");
});

test("stretches of reporting are split at breaks of more than 30 days", () => {
  const dates = ["2026-01-01", "2026-01-02", "2026-02-01", "2026-03-04", "2026-03-05"];
  const runs = splitRuns(dates.map((date) => ({ date })));
  assert.deepEqual(
    runs.map((run) => run.map((point) => point.date)),
    [
      ["2026-01-01", "2026-01-02", "2026-02-01"],
      ["2026-03-04", "2026-03-05"],
    ],
  );
  assert.deepEqual(splitRuns([]), []);
  assert.equal(typicalStepDays(["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-10"]), 1);
  assert.equal(typicalStepDays(["2026-01-01"]), 1);
});

test("after a long break there is no forecast until enough reports follow it", () => {
  // 100 daily reports near ₹4,000, nothing for 73 days, then three reports near ₹1,300.
  const before = series(100, (i) => 4000 + (i % 5) * 50, "2026-06-01");
  const after = series(3, () => 1300, "2026-11-21");
  const result = forecastPrices([...before, ...after], new Date("2026-11-24T06:00:00Z"));
  assert.equal(result.status, "trend_only");
  if (result.status !== "trend_only") return;
  assert.equal(result.reason, "resumed");
  assert.deepEqual(result.resumed, {
    since: "2026-11-21",
    reports: 3,
    minimumReports: MINIMUM_REPORTS,
  });
  assert.equal(result.backtest, null);
  // The trend still shows everything that was reported.
  assert.equal(result.trend.reportCount, 103);
  assert.equal(result.trend.latestPrice, 1300);
});

test("a forecast after a break is built from the reports since the break only", () => {
  const before = series(60, () => 4000, "2026-01-01");
  const after = series(80, (i) => 1000 + i * 10, "2026-06-01");
  const result = forecastPrices([...before, ...after], new Date("2026-08-20T06:00:00Z"));
  assert.equal(result.status, "forecast");
  if (result.status !== "forecast") return;
  // Latest price is ₹1,790 and rising by ₹10 a report; ₹4,000 from before the break plays no part.
  assert.ok(
    result.points[0].price > 1750 && result.points[0].price < 1900,
    `expected a forecast near the latest price, got ${result.points[0].price}`,
  );
  assert.equal(result.trend.reportCount, 140);
});

test("a break followed by old reports is out of date, not 'started again'", () => {
  const before = series(60, () => 4000, "2026-01-01");
  const after = series(5, () => 1300, "2026-06-01");
  const result = forecastPrices([...before, ...after], new Date("2026-09-01T00:00:00Z"));
  assert.equal(result.status, "trend_only");
  if (result.status === "trend_only") assert.equal(result.reason, "stale");
});

test("a row that cannot be right is left out and listed", () => {
  // One report at a hundredth of the others: a price per kg entered as a price per quintal.
  const points = series(120, (i) => (i === 117 ? 20 : 2000 + (i % 5) * 30));
  const now = new Date("2026-09-29T06:00:00Z");
  const result = forecastPrices(points, now);
  assert.notEqual(result.status, "insufficient_history");
  if (result.status === "insufficient_history") return;
  assert.deepEqual(result.trend.leftOut, [{ date: "2026-09-26", price: 20 }]);
  assert.equal(result.trend.reportCount, 119);
  assert.ok(result.trend.history.every((point) => point.price >= 2000));
  // Without the guard the last few reports' average would be dragged to about ₹800.
  if (result.status === "forecast") {
    for (const point of result.points) assert.ok(point.price > 1900 && point.price < 2200);
  }
  // The same series without that row gives the same answer.
  const clean = forecastPrices(
    points.filter((_, i) => i !== 117),
    now,
  );
  assert.equal(clean.status, result.status);
  if (clean.status === "forecast" && result.status === "forecast") {
    assert.deepEqual(clean.points, result.points);
  }
});

test("a real swing in prices is not mistaken for an entry error", () => {
  // The price doubles and stays there: its neighbours move with it.
  const points = series(120, (i) => (i < 80 ? 1000 : 2400) + (i % 4) * 25);
  const { leftOut, series: kept } = prepareReports(points);
  assert.deepEqual(leftOut, []);
  assert.equal(kept.length, 120);
  // Two wrong rows next to each other are both caught.
  const twoBad = series(60, (i) => (i === 30 || i === 31 ? 15 : 1800));
  assert.equal(prepareReports(twoBad).leftOut.length, 2);
  // Leaving out a lone report between two gaps opens a break, so the stretches are split there.
  const bridge = [
    ...series(45, () => 2000, "2026-01-01"),
    { date: "2026-03-08", price: 18 },
    ...series(45, () => 2100, "2026-03-30"),
  ];
  const prepared = prepareReports(bridge);
  assert.equal(prepared.leftOut.length, 1);
  assert.equal(prepared.runs.length, 2);
});

test("impossible dates are dropped", () => {
  const out = dailySeries([
    { date: "2026-13-45", price: 900 },
    { date: "2026-02-30", price: 900 },
    { date: "2026-02-28", price: 1000 },
  ]);
  assert.deepEqual(out, [{ date: "2026-02-28", price: 1000 }]);
});

test("the same saved prices always give the same forecast", () => {
  const a = series(100, (i) => 1500 + 40 * Math.sin(i / 5) + i * 3);
  const now = new Date("2026-09-10T00:00:00Z");
  const first = forecastPrices(a, now);
  const second = forecastPrices(a.slice(), now);
  assert.deepEqual(first, second);
});
