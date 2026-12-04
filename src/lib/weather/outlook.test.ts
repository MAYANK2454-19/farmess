import assert from "node:assert/strict";
import test from "node:test";
import { parseOpenMeteoDaily, type DailyWeather } from "./daily.ts";
import { conditionOf, summariseOutlook } from "./outlook.ts";

const day = (
  date: string,
  rainMm: number | null,
  extra: Partial<DailyWeather> = {},
): DailyWeather => ({
  date,
  rainMm,
  tmaxC: 24,
  tminC: 11,
  ...extra,
});

test("the coming week starts today and leaves past days out", () => {
  const rows = [
    day("2026-12-02", 30),
    day("2026-12-03", 12),
    day("2026-12-04", 0),
    day("2026-12-05", 0.4),
    day("2026-12-06", 18.26, { rainChance: 80, code: 63 }),
    day("2026-12-07", 3),
    day("2026-12-08", 0),
    day("2026-12-09", 0),
    day("2026-12-10", 0),
    day("2026-12-11", 50),
  ];
  const outlook = summariseOutlook(rows, "2026-12-04", "Jammu");
  assert.ok(outlook);
  assert.equal(outlook.place, "Jammu");
  assert.deepEqual(
    outlook.days.map((d) => d.date),
    [
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
    ],
  );
  assert.equal(outlook.rainTotalMm, 21.7, "0 + 0.4 + 18.3 + 3, past and later days left out");
  assert.equal(outlook.wetDays, 2, "only days with 2.5 mm or more");
  assert.equal(outlook.firstWetDate, "2026-12-06");
  assert.deepEqual(outlook.wettest, { date: "2026-12-06", rainMm: 18.3 });
  assert.equal(outlook.days[2].rainChance, 80);
  assert.equal(outlook.days[2].condition, "rain");
});

test("a dry week has no wet day and no wettest day", () => {
  const dates = [
    "2026-12-04",
    "2026-12-05",
    "2026-12-06",
    "2026-12-07",
    "2026-12-08",
    "2026-12-09",
  ];
  const rows = dates.map((date, i) => day(date, 0, { tmaxC: 20 + i, tminC: 5 - i, code: 0 }));
  const outlook = summariseOutlook(rows, "2026-12-04", "");
  assert.ok(outlook);
  assert.equal(outlook.days.length, 6, "fewer days than seven are shown as they are");
  assert.equal(outlook.wetDays, 0);
  assert.equal(outlook.firstWetDate, null);
  assert.equal(outlook.wettest, null);
  assert.equal(outlook.rainTotalMm, 0);
  assert.equal(outlook.hottestC, 25);
  assert.equal(outlook.coldestC, 0);
  assert.equal(outlook.days[0].condition, "clear");
});

test("no figures from today on gives no outlook, and missing rain stays unknown", () => {
  assert.equal(summariseOutlook([day("2026-12-01", 5)], "2026-12-04", "Jammu"), null);
  assert.equal(summariseOutlook([], "2026-12-04", "Jammu"), null);
  const outlook = summariseOutlook(
    [day("2026-12-04", null), day("2026-12-05", null)],
    "2026-12-04",
    "Jammu",
  );
  assert.ok(outlook);
  assert.equal(outlook.rainTotalMm, null, "no rain figure is not the same as no rain");
  assert.equal(outlook.wetDays, 0);
  assert.equal(outlook.days[0].condition, "unknown");
});

test("the word for the day follows the weather code, and the amount of rain has the last word", () => {
  assert.equal(conditionOf(0, 0), "clear");
  assert.equal(conditionOf(1, null), "clear");
  assert.equal(conditionOf(2, 0), "partly_cloudy");
  assert.equal(conditionOf(3, 0.1), "cloudy");
  assert.equal(conditionOf(45, 0), "fog");
  assert.equal(conditionOf(53, 1), "drizzle");
  assert.equal(conditionOf(53, 6), "rain", "a drizzle code with 6 mm is a rainy day");
  assert.equal(conditionOf(61, 40), "heavy_rain");
  assert.equal(conditionOf(65, 10), "heavy_rain");
  assert.equal(conditionOf(81, 4), "rain");
  assert.equal(
    conditionOf(63, 2.4),
    "drizzle",
    "a rain code with under 2.5 mm reads as light rain",
  );
  assert.equal(
    conditionOf(61, 0),
    "cloudy",
    "a rain code with no rain forecast is not a rainy day",
  );
  assert.equal(conditionOf(3, 0.3), "cloudy", "a trace of rain does not change a cloudy day");
  assert.equal(conditionOf(95, 60), "storm");
  assert.equal(conditionOf(73, 5), "snow");
  assert.equal(conditionOf(null, 0), "unknown");
  assert.equal(conditionOf(undefined, 0.5), "drizzle");
  assert.equal(conditionOf(null, 3), "rain");
});

test("the chance of rain and the weather code are read only when the source sends them", () => {
  const rows = parseOpenMeteoDaily({
    daily: {
      time: ["2026-12-04", "2026-12-05", "2026-12-06"],
      precipitation_sum: [0, 4.2, 1],
      temperature_2m_max: [22, 21, 20],
      temperature_2m_min: [9, 8, 7],
      precipitation_probability_max: [5, 85, 140],
      weather_code: [1, 63, 300],
    },
  });
  assert.deepEqual(rows, [
    { date: "2026-12-04", rainMm: 0, tmaxC: 22, tminC: 9, rainChance: 5, code: 1 },
    { date: "2026-12-05", rainMm: 4.2, tmaxC: 21, tminC: 8, rainChance: 85, code: 63 },
    { date: "2026-12-06", rainMm: 1, tmaxC: 20, tminC: 7, rainChance: null, code: null },
  ]);
  const plain = parseOpenMeteoDaily({
    daily: {
      time: ["2026-12-04"],
      precipitation_sum: [0],
      temperature_2m_max: [22],
      temperature_2m_min: [9],
    },
  });
  assert.deepEqual(plain, [{ date: "2026-12-04", rainMm: 0, tmaxC: 22, tminC: 9 }]);
});
