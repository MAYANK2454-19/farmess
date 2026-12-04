/**
 * The weather of the coming week for one place, in the form shown to people:
 * seven days with rain, the chance of rain, temperatures and a plain word for
 * the sky, plus the few totals the page turns into sentences.
 *
 * Source: the Open-Meteo forecast for a district centre or a chosen spot. It
 * is a forecast for an area, not for one field, and not a guarantee.
 */

import { weatherDayNumber, type DailyWeather } from "./daily.ts";

/** India Meteorological Department: a day with 2.5 mm or more counts as a rainy day. */
export const WET_DAY_MM = 2.5;
/** From here a day's rain is called heavy on the page (IMD "rather heavy": 35.6 mm or more). */
export const HEAVY_DAY_MM = 35.6;
/** Vegetables and fruit lose quality fast from about this temperature. */
export const HOT_DAY_C = 40;
export const OUTLOOK_DAYS = 7;

export type OutlookCondition =
  | "clear"
  | "partly_cloudy"
  | "cloudy"
  | "fog"
  | "drizzle"
  | "rain"
  | "heavy_rain"
  | "storm"
  | "snow"
  | "unknown";

export type OutlookDay = {
  date: string;
  rainMm: number | null;
  /** Highest chance of rain in the day, 0 to 100. */
  rainChance: number | null;
  tmaxC: number | null;
  tminC: number | null;
  condition: OutlookCondition;
};

export type WeatherOutlook = {
  /** District or place the forecast is for; empty when the place has no name. */
  place: string;
  source: "Open-Meteo";
  /** Today and the following days, at most seven, in date order. */
  days: OutlookDay[];
  /** Rain over those days in mm, to one decimal; null when no day has a rain figure. */
  rainTotalMm: number | null;
  /** Days with 2.5 mm of rain or more. */
  wetDays: number;
  firstWetDate: string | null;
  wettest: { date: string; rainMm: number } | null;
  hottestC: number | null;
  coldestC: number | null;
};

const round1 = (value: number) => Math.round(value * 10) / 10;

/** A plain word for the day, from the WMO weather code and the day's rain. */
export function conditionOf(
  code: number | null | undefined,
  rainMm: number | null,
): OutlookCondition {
  let condition: OutlookCondition = "unknown";
  if (code !== null && code !== undefined) {
    if (code <= 1) condition = "clear";
    else if (code === 2) condition = "partly_cloudy";
    else if (code === 3) condition = "cloudy";
    else if (code === 45 || code === 48) condition = "fog";
    else if (code >= 51 && code <= 57) condition = "drizzle";
    else if (code === 65 || code === 67 || code === 82) condition = "heavy_rain";
    else if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) condition = "rain";
    else if ((code >= 71 && code <= 77) || code === 85 || code === 86) condition = "snow";
    else if (code >= 95) condition = "storm";
  }
  // The amount of rain has the last word, so the word agrees with the figure beside it:
  // a "drizzle" day with 40 mm is a heavy-rain day, and a "rain" day with 1 mm is light rain.
  if (rainMm !== null && condition !== "snow" && condition !== "storm") {
    const rainy = condition === "drizzle" || condition === "rain" || condition === "heavy_rain";
    if (rainMm >= HEAVY_DAY_MM) return "heavy_rain";
    if (rainMm >= WET_DAY_MM) return condition === "heavy_rain" ? "heavy_rain" : "rain";
    if (rainMm >= 0.1) return rainy || condition === "unknown" ? "drizzle" : condition;
    if (rainy) return "cloudy";
  }
  return condition;
}

/**
 * The coming week from a list of daily rows (which may also hold past days).
 * `today` is the date in India, YYYY-MM-DD. Null when no day from today on has
 * any figure.
 */
export function summariseOutlook(
  rows: readonly DailyWeather[],
  today: string,
  place: string,
): WeatherOutlook | null {
  const first = weatherDayNumber(today);
  const days: OutlookDay[] = rows
    .filter((row) => {
      const day = weatherDayNumber(row.date);
      return day >= first && day < first + OUTLOOK_DAYS;
    })
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((row) => ({
      date: row.date,
      rainMm: row.rainMm === null ? null : round1(row.rainMm),
      rainChance: row.rainChance ?? null,
      tmaxC: row.tmaxC,
      tminC: row.tminC,
      condition: conditionOf(row.code, row.rainMm),
    }));
  if (days.length === 0) return null;

  const withRain = days.filter(
    (day): day is OutlookDay & { rainMm: number } => day.rainMm !== null,
  );
  const wet = withRain.filter((day) => day.rainMm >= WET_DAY_MM);
  const wettest = wet.reduce<{ date: string; rainMm: number } | null>(
    (best, day) =>
      !best || day.rainMm > best.rainMm ? { date: day.date, rainMm: day.rainMm } : best,
    null,
  );
  const highs = days.map((day) => day.tmaxC).filter((value): value is number => value !== null);
  const lows = days.map((day) => day.tminC).filter((value): value is number => value !== null);

  return {
    place,
    source: "Open-Meteo",
    days,
    rainTotalMm: withRain.length
      ? round1(withRain.reduce((sum, day) => sum + day.rainMm, 0))
      : null,
    wetDays: wet.length,
    firstWetDate: wet[0]?.date ?? null,
    wettest,
    hottestC: highs.length ? Math.round(Math.max(...highs)) : null,
    coldestC: lows.length ? Math.round(Math.min(...lows)) : null,
  };
}
