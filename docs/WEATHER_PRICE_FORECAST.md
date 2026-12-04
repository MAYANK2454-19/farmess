# Weather-aware price forecast

The price-trend panel now evaluates three forecasts against the "price stays the same"
baseline and shows each one only if it beats that baseline on recent reports it never saw:

1. a statistical model on the chosen mandi alone (`price-forecast.ts`);
2. gradient-boosted trees pooled across every crop and mandi in the state (`ml-forecast.ts`);
3. **gradient-boosted trees with district weather** (`weather-forecast.ts`), described here.

## The week's weather, for every district

Separate from the price models, the price page shows the weather of the coming week for the
district of the mandi on screen, or for the district chosen in the filters when no crop is chosen
yet. It is open to everyone, like the prices, and does not wait for a price forecast: until
4 Dec 2026 it was drawn only where a price model could run and weather had already been saved,
which left it out of almost every search.

- **What is shown.** Seven days from today: rain in mm, the highest chance of rain in the day,
  maximum and minimum temperature and a word for the sky. Above them, one sentence on the rain
  (how many days, how much, the wettest day) and one on the temperatures. Below them, what it
  means for selling: move or cover produce before the first wet day, or take care in great heat.
- **Rules.** A day with 2.5 mm or more counts as a rainy day (the India Meteorological
  Department's definition) and is highlighted; 35.6 mm or more is called heavy rain. The word for
  the day follows the amount of rain beside it, so a day never reads "Rain" next to "No rain".
- **Where it comes from.** `GET /api/weather/outlook?state=&district=` reads the Open-Meteo
  forecast for the district centre. The centre comes from weather already saved for the district,
  otherwise from OpenStreetMap, asked one district at a time and remembered for a day. Only
  districts on Farmess's own list are looked up. The forecast itself is kept for three hours.
- **Beside transport and storage.** The farmer's "Weather near this search" panel shows the same
  seven days for the chosen spot, under the current conditions.
- **Code.** `src/lib/weather/outlook.ts` (the week and its totals, tested),
  `src/features/weather/weather-outlook.tsx` (the block and its sentences),
  `src/app/api/weather/outlook/route.ts`.

It is a forecast for an area, not for one field, and the page says so.

## Inputs

Trained on every mandi of the same crop in the state, each with the weather of its own district:

| Group                    | Inputs                                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| Price (same as model 2)  | Recent changes over 1-10 reports, distance from the 10-report average, volatility, season, reporting gap                       |
| Weather already seen     | Rain over the last 3, 7 and 30 days; mean maximum and minimum temperature over 7 days; how warm the week was against the month |
| Weather on forecast days | Total rain, the wettest day and the mean maximum temperature between the latest report and the forecast date                   |

Weather comes from Open-Meteo for the district centre (found with OpenStreetMap): past days from
the archive API, saved in `weather_daily`; the coming 16 days from the forecast API, read when a
forecast is requested and never saved as if they had happened. Past values are weather-model
analysis, not weather-station readings.

## Honest testing

Training uses the weather that actually happened on the forecast days, so the model can learn
what rain does to a crop's price. Testing is stricter. On the mandi's latest reports, which the
model never saw, it is given **only weather known on the day of the forecast** (the previous
days stand in for the coming ones), and it must beat the baseline under that handicap to be
shown. The error it would have had with the real weather of those days is reported next to it
as the best case. A real forecast, with Open-Meteo's forecast for the coming days, should fall
between the two.

The panel also reports what share of the model's learning came from weather inputs, so a model
that passes on price patterns alone is not presented as a weather effect.

## Weather possibilities

When the weather model is shown, the same forecast is repeated for three cases at the last
forecast date:

- **If it stays dry**: no rain on the forecast days;
- **With the forecast rain**: what Open-Meteo expects;
- **With heavy rain**: as wet as the wettest tenth of past periods of the same length.

These are what-if estimates learned from past weeks with similar weather, not a weather
forecast and not a guarantee. If past periods never reached 10 mm of rain, or the model found no
rain effect, the panel says so instead of showing numbers.

## When no forecast is made at all

These rules apply to all three models and come before any testing (`price-forecast.ts`):

- **Out of date.** A forecast covers the next 7 reports after the latest saved one. Once those
  dates have passed (more than 7 days for a mandi that reports daily, never more than 14), the
  panel shows the trend and says the prices are out of date. It does not print a forecast for
  dates that are already behind us.
- **Reporting started again.** A gap of more than 30 days between two reports starts a new
  stretch of reporting. The models see one stretch at a time, so the price before an off-season
  is never treated as "the report before" the first one after it, and no forecast is made until
  the new stretch has 40 reports. On 27 Nov 2026 this held back 13 of the 33 mandi series that
  had enough history, most of them mandis that had reported nothing for October and most of
  November. Kathua cauliflower, for example, came back at ₹1,350 after ₹5,000 in September; the
  earlier code forecast ₹3,065 for the next day.
- **Likely entry errors.** A report more than 4 times above or below the reports around it
  (up to 5 on each side) is left out of the trend and the models, and the panel says how many
  were left out. The saved data had 3 such rows, all at Narwal Jammu in June 2026: tomato at
  ₹16.50 a quintal and cauliflower at ₹32.50 and ₹42.50, prices per kg entered as per quintal.

## When a tested model is shown

Being ahead of the baseline by a rupee is not enough (`forecast-skill.ts`). A model is shown
only when, on the reports it was tested on, its error was

- more than 2% below the baseline's over the whole test, and
- below the baseline's in the earlier half of the test and in the later half.

Why: the rule was tried on the saved prices themselves. It was applied to the first two thirds
of each test and the model was then scored on the last third.

| Model            | Rule on the first two thirds | Series passing | Still ahead on the last third | Error there, against the baseline |
| ---------------- | ---------------------------- | -------------- | ----------------------------- | --------------------------------- |
| Statistical      | Simply ahead                 | 19 of 37       | 10                            | 5% lower                          |
| Statistical      | Ahead in each third, by 2%   | 12 of 37       | 6                             | 10% lower                         |
| Machine learning | Simply ahead                 | 17 of 34       | 12                            | 4% lower                          |
| Machine learning | Ahead in each third, by 2%   | 11 of 34       | 10                            | 5% lower                          |

Fewer forecasts are shown; the ones shown hold up better.

## What was tried to make the models themselves more accurate

On 4 Dec 2026 twelve variants were compared on reports held back from them (stretches that
ended before October for choosing, stretches still running in November for confirming):

- statistical: more ways to forecast (pull back towards the recent average, medians, "no
  change" as a choice), choosing on all earlier reports, averaging the best three;
- machine learning: shrinking predictions towards "no change", position within the last 30
  reports, and signals from the other mandis of the same crop (how far this mandi stands from
  their median, and how that median moved in 3 and 7 days).

None was reliably better than what is in use: every variant's error stayed within 96% to 104%
of the baseline's across the 37 stretches, and no ordering held on both sets. Over one to
seven reports ahead, a mandi's modal price is close to a random walk, and one year of history
for about six mandis a crop is not enough to learn more. The models were left as they are. More
history (several years, more mandis) is the change most likely to help.

## Checked on real data (reports to 27 Nov 2026, Jammu and Kashmir)

Run on 4 Dec 2026 over every saved series (52 mandi series in five states) with the rules above.

| Mandi and crop            | Baseline error | Weather model (known-only) | Shown?                    |
| ------------------------- | -------------- | -------------------------- | ------------------------- |
| Tomato, Narwal Jammu      | ₹322           | ₹274                       | Yes                       |
| Onion, Narwal Jammu       | ₹414           | ₹407                       | No, ahead by less than 2% |
| Potato, Narwal Jammu      | ₹28            | ₹37                        | No                        |
| Cauliflower, Narwal Jammu | ₹501           | ₹532                       | No                        |

Errors are the average absolute error per quintal over the next 7 reports. Across all 52
series no model was shown without clearly beating the baseline, and no forecast fell outside
half to twice the latest price. A forecast of some kind is shown for 4 series: tomato at Narwal
Jammu, garlic at Parimpore and Kathua, and potato at Bareilly.

## Limits

- A weather forecast needs weather saved for the mandi's district; it is fetched in the
  background the first time a crop is looked up there, and the panel says so meanwhile.
- At least 300 training examples and 40 report days for the mandi are required.
- Open-Meteo's free API is for non-commercial use (`OPEN_METEO_NON_COMMERCIAL_USE=true`); a
  paid key (`OPEN_METEO_CUSTOMER_API_KEY`) switches both endpoints to the customer API.
