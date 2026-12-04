import { HOT_DAY_C, type OutlookCondition, type WeatherOutlook } from "@/lib/weather/outlook";

/*
 * The weather of the coming week, in words a farmer can act on: how much rain
 * and on which days, how hot and cold it gets, and what that means for moving
 * or keeping produce. Shown beside mandi prices (for a district) and beside
 * transport and storage options (for the chosen spot).
 */

const CONDITION_LABEL: Record<OutlookCondition, string> = {
  clear: "Clear sky",
  partly_cloudy: "Partly cloudy",
  cloudy: "Cloudy",
  fog: "Fog",
  drizzle: "Light rain",
  rain: "Rain",
  heavy_rain: "Heavy rain",
  storm: "Thunderstorm",
  snow: "Snow",
  unknown: "",
};

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const asDate = (date: string) => new Date(`${date}T00:00:00.000Z`);

function shortDate(date: string): string {
  return asDate(date).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

function amount(mm: number): string {
  return String(Math.round(mm * 10) / 10);
}

/** How much rain is coming, as one sentence. */
export function rainSentence(outlook: WeatherOutlook): string {
  const days = outlook.days.length;
  if (outlook.rainTotalMm === null) return "The rain forecast is not available.";
  if (outlook.wetDays === 0) {
    return outlook.rainTotalMm < 1
      ? `No rain is expected in the next ${days} days.`
      : `Only light rain is expected in the next ${days} days, ${amount(outlook.rainTotalMm)} mm in all.`;
  }
  const wettest = outlook.wettest;
  if (outlook.wetDays === 1 && wettest) {
    return `Rain is expected on 1 of the next ${days} days: ${amount(wettest.rainMm)} mm on ${shortDate(wettest.date)}.`;
  }
  return wettest
    ? `Rain is expected on ${outlook.wetDays} of the next ${days} days, ${amount(outlook.rainTotalMm)} mm in all. The wettest day is ${shortDate(wettest.date)} with ${amount(wettest.rainMm)} mm.`
    : `Rain is expected on ${outlook.wetDays} of the next ${days} days, ${amount(outlook.rainTotalMm)} mm in all.`;
}

/** What the week's weather means for moving or keeping produce. */
export function sellingTip(outlook: WeatherOutlook): string {
  const firstDay = outlook.days[0]?.date;
  if (outlook.wetDays > 0 && outlook.firstWetDate) {
    return outlook.firstWetDate === firstDay
      ? "Rain is expected today. Keep produce covered and allow extra time for transport."
      : `Wet days can delay transport and damage produce kept in the open. If you can, move or cover your produce before ${shortDate(outlook.firstWetDate)}.`;
  }
  if (outlook.hottestC !== null && outlook.hottestC >= HOT_DAY_C) {
    return "Very hot days spoil vegetables and fruit faster. Move produce early in the morning and keep it in the shade.";
  }
  return "No rainy day is forecast, so the weather should not hold up transport or drying this week.";
}

export function WeatherOutlookView({
  outlook,
  headingId,
  level = 3,
}: {
  outlook: WeatherOutlook;
  headingId: string;
  /** Heading level, so the block fits under the heading of the panel it sits in. */
  level?: 2 | 3;
}) {
  if (outlook.days.length === 0) return null;
  const Heading = level === 2 ? "h2" : "h3";
  const days = outlook.days.length;
  const today = outlook.days[0].date;
  return (
    <div className="weather-outlook" aria-labelledby={headingId}>
      <Heading id={headingId}>
        {outlook.place
          ? `Weather for the next ${days} days in ${outlook.place} district`
          : `Weather for the next ${days} days at this location`}
      </Heading>
      <p className="weather-outlook-lead">
        {rainSentence(outlook)}
        {outlook.hottestC !== null && outlook.coldestC !== null
          ? ` Days reach ${outlook.hottestC}°C and nights fall to ${outlook.coldestC}°C.`
          : ""}
      </p>
      <ul className="weather-outlook-days">
        {outlook.days.map((day) => {
          const wet = day.rainMm !== null && day.rainMm >= 2.5;
          const label = CONDITION_LABEL[day.condition];
          return (
            <li key={day.date} className={wet ? "weather-day is-wet" : "weather-day"}>
              <span className="weather-day-name">
                {day.date === today ? "Today" : WEEKDAYS[asDate(day.date).getUTCDay()]}
              </span>
              <span className="weather-day-date">{shortDate(day.date)}</span>
              <strong className="weather-day-rain">
                {day.rainMm === null
                  ? "-"
                  : day.rainMm < 0.1
                    ? "No rain"
                    : `${amount(day.rainMm)} mm`}
              </strong>
              {day.rainChance !== null ? (
                <span className="weather-day-chance">{`${Math.round(day.rainChance)}% chance of rain`}</span>
              ) : null}
              {label ? <span className="weather-day-sky">{label}</span> : null}
              <span className="weather-day-temp">
                {day.tmaxC === null ? "-" : `${Math.round(day.tmaxC)}°`}
                {day.tminC === null ? "" : ` / ${Math.round(day.tminC)}°`}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="weather-outlook-tip">
        <strong>What this means for selling.</strong> {sellingTip(outlook)}
      </p>
      <p className="weather-outlook-source">
        {outlook.place
          ? "Forecast for the district centre from "
          : "Forecast for the chosen spot from "}
        <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
          Open-Meteo
        </a>
        . It is a forecast for the area, not a guarantee for one field.
      </p>
    </div>
  );
}
