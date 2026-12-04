import assert from "node:assert/strict";
import test from "node:test";

import {
  buildPriceIndex,
  roadDistanceKm,
  sortIndexMandis,
  straightLineKm,
  type IndexReport,
} from "./price-index.ts";

const today = "2026-12-04";
const report = (
  market: string,
  district: string,
  date: string,
  prices: [number, number, number],
  extra: Partial<IndexReport> = {},
): IndexReport => ({
  market,
  district,
  variety: "Potato",
  date,
  min: prices[0],
  modal: prices[1],
  max: prices[2],
  source: "history",
  ...extra,
});

const jammu = { latitude: 32.73, longitude: 74.86 };
const srinagar = { latitude: 34.08, longitude: 74.8 };
const rajouri = { latitude: 33.38, longitude: 74.31 };
const centres: Record<string, typeof jammu> = {
  Jammu: jammu,
  Srinagar: srinagar,
  Rajouri: rajouri,
};

test("each mandi shows its latest day, with the lowest, usual and highest price of that day", () => {
  const index = buildPriceIndex(
    [
      report("MAC F&V Market Narwal Jammu", "Jammu", "2026-12-03", [800, 1000, 1200]),
      report("MAC F&V Market Narwal Jammu", "Jammu", "2026-12-02", [700, 900, 1100]),
      // Two varieties on the latest day: the range covers both, the usual price is their average.
      report("Parimpore Srinagar (F&V)", "Srinagar", "2026-12-02", [1500, 1800, 2000], {
        variety: "Red",
      }),
      report("Parimpore Srinagar (F&V)", "Srinagar", "2026-12-02", [1200, 1400, 1600], {
        variety: "Local",
      }),
    ],
    { today },
  );
  assert.equal(index.mandis.length, 2);
  const narwal = index.mandis.find((mandi) => mandi.district === "Jammu");
  assert.deepEqual(
    [narwal?.date, narwal?.ageDays, narwal?.lowest, narwal?.modal, narwal?.highest],
    ["2026-12-03", 1, 800, 1000, 1200],
  );
  const parimpore = index.mandis.find((mandi) => mandi.district === "Srinagar");
  assert.deepEqual(
    [parimpore?.lowest, parimpore?.modal, parimpore?.highest, parimpore?.varieties],
    [1200, 1600, 2000, ["Local", "Red"]],
  );
});

test("a renamed mandi is one mandi, and today's list wins over older copies of the same day", () => {
  const index = buildPriceIndex(
    [
      report("Narwal Jammu (F&V)", "Jammu", "2026-11-20", [700, 900, 1100]),
      report("MAC F&V Market Narwal Jammu", "Jammu", "2026-12-04", [800, 1000, 1200], {
        source: "saved",
      }),
      report("MAC F&V Market Narwal Jammu", "Jammu", "2026-12-04", [900, 1100, 1300], {
        source: "today",
      }),
    ],
    { today },
  );
  assert.equal(index.mandis.length, 1);
  assert.deepEqual(
    [index.mandis[0].market, index.mandis[0].modal, index.mandis[0].source],
    ["MAC F&V Market Narwal Jammu", 1100, "today"],
  );
});

test("a mandi that has not reported for a month is left off and counted", () => {
  const index = buildPriceIndex(
    [
      report("Kathua (F&V)", "Kathua", "2026-12-03", [900, 1000, 1100]),
      report("Batengoo Anantnag (F&V)", "Anantnag", "2026-09-22", [900, 1000, 1100]),
      // A date in the future is never used.
      report("Kathua (F&V)", "Kathua", "2026-12-09", [1, 2, 3]),
    ],
    { today },
  );
  assert.deepEqual(
    index.mandis.map((mandi) => mandi.market),
    ["Kathua (F&V)"],
  );
  assert.equal(index.olderMandis, 1);
  assert.equal(index.mandis[0].date, "2026-12-03");
});

test("mandis are compared with the average of those reporting in the same week", () => {
  const index = buildPriceIndex(
    [
      report("A", "Jammu", "2026-12-03", [800, 1000, 1200]),
      report("B", "Srinagar", "2026-12-02", [1300, 1500, 1700]),
      report("C", "Rajouri", "2026-11-12", [400, 500, 600]),
    ],
    { today },
  );
  assert.deepEqual(index.summary, {
    mandis: 2,
    newestDate: "2026-12-03",
    lowest: 800,
    highest: 1700,
    averageModal: 1250,
    highestModal: { market: "B", district: "Srinagar", modal: 1500 },
    lowestModal: { market: "A", district: "Jammu", modal: 1000 },
  });
  const versus = Object.fromEntries(index.mandis.map((m) => [m.market, m.versusAverage]));
  assert.deepEqual(versus, { A: -20, B: 20, C: null });
});

test("the chosen district comes first, then the nearest, then mandis whose distance is not known", () => {
  const index = buildPriceIndex(
    [
      report("Parimpore", "Srinagar", "2026-12-03", [1300, 1500, 1700]),
      report("Phaliana", "Rajouri", "2026-12-03", [900, 1100, 1300]),
      report("Kathua (F&V)", "Kathua", "2026-12-03", [900, 1000, 1100]),
      report("Narwal", "Jammu", "2026-12-03", [800, 1000, 1200]),
    ],
    {
      today,
      isChosenDistrict: (district) => district === "Jammu",
      origin: jammu,
      centreOf: (district) => centres[district] ?? null,
    },
  );
  assert.deepEqual(
    index.mandis.map((mandi) => mandi.district),
    ["Jammu", "Rajouri", "Srinagar", "Kathua"],
  );
  const [own, near, far, unknown] = index.mandis;
  assert.deepEqual([own.sameDistrict, own.distanceKm], [true, null]);
  assert.ok(
    near.distanceKm !== null && far.distanceKm !== null && near.distanceKm < far.distanceKm,
  );
  assert.equal(unknown.distanceKm, null);

  assert.deepEqual(
    sortIndexMandis(index.mandis, "highest").map((mandi) => mandi.modal),
    [1500, 1100, 1000, 1000],
  );
  assert.equal(sortIndexMandis(index.mandis, "lowest")[0].modal, 1000);
});

test("road distance is the straight line plus an allowance, to the nearest 5 km", () => {
  const line = straightLineKm(jammu, srinagar);
  assert.ok(
    line > 145 && line < 155,
    `Jammu to Srinagar is about 150 km in a straight line, got ${line}`,
  );
  const road = roadDistanceKm(jammu, srinagar);
  assert.equal(road % 5, 0);
  assert.ok(road > line && road < line * 1.4);
  assert.equal(roadDistanceKm(jammu, jammu), 5);
});

test("nothing usable gives an empty index", () => {
  const index = buildPriceIndex(
    [report("A", "Jammu", "not a date", [1, 2, 3]), report("", "Jammu", "2026-12-03", [1, 2, 3])],
    { today },
  );
  assert.deepEqual(index, { mandis: [], summary: null, olderMandis: 0 });
});
