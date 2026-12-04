# Automatic mandi price fetch

Nobody imports prices by hand any more. When a farmer or buyer looks up a crop for their area,
Farmess fetches that crop's reported mandi prices from data.gov.in itself: today's reports and
up to a year of history. The admin's import screen still exists, but only for loading a whole
state in advance.

## What triggers a fetch

| Action                                         | Area used                                    |
| ---------------------------------------------- | -------------------------------------------- |
| Searching on **Market Prices** (farmer, buyer) | The state and district chosen in the filters |
| Searching on the public page `/markets`        | The same, once visitors are let in (below)   |
| Saving a produce lot                           | The farmer's profile state and district      |
| Posting a buyer requirement                    | The buyer's profile state and district       |

A fetch starts when something is missing, and also when nothing looks missing but the last finished
fetch for that crop and area is more than 3 hours old. The dates alone cannot say that nothing is
missing; the next section says why.

Opening Market Prices without filters starts from the area saved in the profile, so the person
only types the crop. What they type is matched to the source's spelling first
(`src/lib/market-data/commodities.ts`): data.gov.in matches names exactly and is case-sensitive,
so "tomatoes", "bhindi" or "PADDY" become `Tomato`, `Bhindi(Ladies Finger)` and
`Paddy(Dhan)(Common)`. The 155 names in that file were each checked against the source.

## What is fetched

1. **Today's reports** from the current-day resource ("Current daily price of various
   commodities"), saved under that resource's link. The live search also keeps the reports it
   just showed.
2. **History** from the "Variety-wise daily market prices" resource, newest first: 12 months
   for a district, 4 months when only a state is known. A later run reads the last 90 days again
   (see below), then continues further back from where the earlier run stopped if older days
   were never reached.
3. **District weather** for every district where the crop is reported (see
   [WEATHER_PRICE_FORECAST.md](./WEATHER_PRICE_FORECAST.md)).

If the chosen district has no mandi reporting the crop, the rest of the state is fetched and
shown instead, and the screen says so.

The newest rows are saved first, about eight seconds after a fetch starts, so the latest prices
are on the page long before the whole year has been read.

## Reports arrive late (the 22 September problem)

During the final presentation on 4 Dec 2026 a search for potato in Rajouri showed prices only up to
22 September, while data.gov.in already listed 20 later report days for the same mandi, up to
3 December. Three things had combined:

1. **data.gov.in adds reports late.** When Rajouri was fetched on 26 November, 22 September really
   was the newest potato report the source had. The reports for 29 September, October and November
   were added afterwards. So "the newest saved date" says nothing about the days before it.
2. **A refresh only looked forward.** A later run read the days newer than the newest saved date
   and then jumped past the saved rows. A report added late for an earlier day, or for another
   mandi of the same area, was never read. And an area was called up to date as soon as any one
   of its mandis had a recent report, so a state or district with one busy mandi was not read
   again at all.
3. **A visitor could not start a fetch.** The public page drew its trend from whatever had been
   saved by the last member who looked that crop up.

What changed:

- **Every refresh reads the last 90 days again** from the top of the source's list
  (`RECHECK_DAYS` in `history-import.ts`), back to the newest saved date when that is older
  still. Rows already saved are simply written again with the same values. With the project's own
  key this is one request for a district. Run against the source on 4 Dec, the new plan brought in
  all 20 missing Rajouri report days in one request.
- **A crop and area is read again every 3 hours** when someone looks it up, even when no gap
  shows in the dates (`REFRESH_AFTER_SECONDS`). The claim in the database enforces the spacing.
- **While older days are still to be read, the recheck uses at most half of a run's rows and
  time**, so a whole state does not spend every run on its newest rows. A recheck that hits the
  limit of one run still counts as done; the next refresh reads the newest rows again.
- **The mandi price index does not wait for any of this.** It is read from data.gov.in at the
  moment it is asked for ([MANDI_PRICE_INDEX.md](./MANDI_PRICE_INDEX.md)), so the latest price of
  every mandi is on the page whatever has or has not been saved.
- **A visitor's search can start a fetch**, once the database lets the public role call the three
  import functions. Until that grant is applied a visitor is told that signing in fetches the rest.

## How data.gov.in matches names

The two datasets behave differently, and neither forgives a spelling.

| Dataset                                            | A filter matches                   | What Farmess does                                               |
| -------------------------------------------------- | ---------------------------------- | --------------------------------------------------------------- |
| Price history ("Variety-wise daily market prices") | the exact value, capitals included | asks with the source's own spelling of state, district and crop |
| Today's reports ("Current daily price")            | single words, best matches first   | uses the exact `.keyword` form of a field for names it knows    |

"Single words" means that in today's reports `filters[state]=Uttar Pradesh` also returns
Madhya Pradesh and Andhra Pradesh, and `filters[commodity]=Bitter gourd` every other gourd.
Measured on 27 Nov 2026: 2,269 rows against 330 with `filters[state.keyword]`, and 712 against
320 with `filters[commodity.keyword]`. The live search therefore asks in the exact form for a
state of the list, a listed crop and a district's name at the source; free text (an unlisted
crop, part of a mandi's name) keeps the word match (`src/lib/market-data/ogd-query.ts`).

## State names

Five states are written differently at the source, in both datasets. Asked for under the usual
name they returned nothing at all, so no price could be shown or fetched for them:

| State                       | Name at data.gov.in   |
| --------------------------- | --------------------- |
| Andaman and Nicobar Islands | `Andaman and Nicobar` |
| Chhattisgarh                | `Chattisgarh`         |
| Delhi                       | `NCT of Delhi`        |
| Kerala                      | `Keralam`             |
| Puducherry                  | `Pondicherry`         |

All 36 states and union territories were checked on 27 Nov 2026 (`OGD_STATE_NAMES` in
`src/lib/location/india.ts`). The other 28 with data use the usual name. No rows were found
under any name for Ladakh, Lakshadweep, or Dadra and Nagar Haveli and Daman and Diu.

The history keeps older spellings for older rows. Kerala's reports before April 2026 are under
`Kerala` and are not read, so a fetch for Kerala reaches back to April 2026 rather than a full
year until then. Uttarakhand's reports before November 2025 are under `Uttrakhand`, which is
already past the year Farmess reads.

## District names

data.gov.in writes many districts its own way, and it matches the district exactly, down to a
trailing space. Asking for "East Champaran" finds nothing, because the source lists that
district as "East Champaran/ Motihari"; "North and Middle Andaman" finds nothing without the
space the source keeps after it. These kinds of difference turned up:

| Kind                       | Example at the source                                             |
| -------------------------- | ----------------------------------------------------------------- |
| Another spelling           | `Gopalgang` for Gopalganj, `Chittor` for Chittoor                 |
| Another name altogether    | `Chhapra` for Saran, `Munghair` for Munger, `Cuddapah` for Kadapa |
| Renamed during the year    | Anantapur is `Anantapur` until May 2026 and `Ananthapuramu` after |
| Two names at the same time | Saran's mandis are under both `Chhapra` and `Saran`               |

So Farmess asks under the source's names, all of them when a district has more than one:

1. **The list in `src/lib/location/ogd-district-names.ts`.** It is built from a scan of every
   district name in the source's price history, state by state, keeping the names with a report
   in the last 400 days. It is generated, not written by hand:

   ```
   node --experimental-strip-types scripts/check-district-names.mts "Uttar Pradesh"
   node --experimental-strip-types scripts/build-district-names.mts
   ```

   The scan reads the history sorted by district, one row at a time: the first row names a
   district, a second request counts that district's rows and gives its newest report, and the
   next read starts that many rows further on. That is two small requests per name, and the
   counts must add up to the state's total (Goa: 95,611 + 53,174 = 148,785). Results are kept in
   `scripts/data/ogd-districts/`; a scan that is cut short carries on from where it stopped.

   The source reads no deeper than ten million rows into a result, and Uttar Pradesh has
   thirteen million. The end of such a state is read in the opposite order, from its last
   district backwards, until the two readings meet.

   The builder gives each source name to the district it fits best by spelling, and prints
   every match that is not the same name so a wrong one is noticed. Names no spelling rule can
   connect ("Chhapra" is Saran) are mapped by hand in `scripts/data/ogd-district-manual.json`,
   using the mandi named in the scan as evidence. Spelling alone is not trusted: it would give
   `The Nilgiris` to Theni, `Asifabad` to Adilabad and `Badaun` to Jalaun as readily as to
   Budaun, and those three are mapped by hand as well.

2. **Reports already saved for the state**, for a district name the source starts using after
   the scan: they carry the source's spelling.

A source name is taken for a district only when it fits that district better than any other
district of the state (`sourceDistrictNames`). "Siwan" is two letters from "Saran" and
"West Godavari" two from "East Godavari", but each is a district of its own and is never
mixed in. The same rule is used by the live price search, the price-trend panel and the
district weather (which looks a district up on the map under its usual name).

All 36 states and union territories were scanned on 27 and 28 Nov 2026; they are listed in
`OGD_DISTRICT_NAMES_CHECKED` in the generated file, and 169 districts are asked for under 221
names of the source. For a state that is not in that list, the live search would look for the
district under another spelling among today's reports, and the automatic fetch would fall back
to the state.

The source renames districts often, so the list ages: scan again (`--redo`) when a district
that used to have prices shows none.

**Names the source has stopped using** are kept apart (`OGD_RETIRED_DISTRICT_NAMES`): a name
with no report for 30 days while another name of the same district has them. The automatic
fetch still reads such a name, because part of the year's history is under it. The live search
of today's reports does not ask under it: nothing is there, and each request counts against a
shared limit.

What the scans showed beyond spellings:

- **Waves of renaming in 2026.** The source switched many districts to new names in April to
  July 2026 (Karnataka: `Mysore` to `Mysuru`, `Shimoga` to `Shivamogga`, `Bijapur` to
  `Vijayapura`; Andhra Pradesh: `Cuddapah` to `YSR Kadapa`) and ten of Tamil Nadu's in
  October 2026 (`Tuticorin` to `Thoothukudi`, `Thiruvellore` to `Thiruvallur`, `Chengalpattu`
  to `Chengalpet`). A year of history therefore sits under two names, and both are asked for.
- **Districts that were dissolved.** Rajasthan undid nine of its new districts; the source
  used the names of eight until March 2026. Each is read with the district its mandis are
  listed under now, checked against a mandi of each: `Jaipur Rural` and `Dudu` with Jaipur,
  `Jodhpur Rural` with Jodhpur, `Kekri` with Ajmer, `Neem Ka Thana` with Sikar, `Sanchore`
  with Jalore, `Gangapur City` with Sawai Madhopur and `Anupgarh` with Sri Ganganagar.
- **Districts whose mandis sit under a neighbour.** The source has no name at all for three
  districts of Uttar Pradesh and lists their mandis under the next district: Moradabad's under
  `Sambhal`, Sultanpur's under `Amethi`, Hapur's under `Ghaziabad`. Each is asked for under
  the neighbour's name, and the panel says which name its mandis are shown under.
- **One name for a whole state.** The source lists all of Delhi's mandis under the single
  district `Delhi`, so that name is used for each of Delhi's eleven districts.
- **One name for a group of districts.** The source keeps the mandis of both Mumbai districts
  under `Mumbai`, so Mumbai City and Mumbai Suburban are both asked for under it. In the
  hand-checked file such a name maps to a list of districts.
- **The name a district had before, or its town.** Punjab's Sahibzada Ajit Singh Nagar is
  `Mohali` at the source, Shaheed Bhagat Singh Nagar is `Nawanshahr` and Sri Muktsar Sahib is
  `Muktsar`; Odisha's Kendujhar is `Keonjhar` and Subarnapur is `Sonepur`; Meghalaya's Ri Bhoi
  is `Nongpoh (R-Bhoi)`; Madhya Pradesh's Narmadapuram was `Hoshangabad` until September 2026.
- **A name written two ways.** Kapurthala (Punjab) was `kapurthala` until November 2025. The
  filter tells capital letters apart, so both writings are asked for.
- **An old name that covered several of today's districts** stays with the district that kept
  it. `Bangalore` held the mandis of Bengaluru Urban, Bengaluru Rural and Ramanagara until May
  2026; it is read for Bengaluru Urban, and the other two have history from May 2026 under
  `Bengaluru Rural` and `Bengaluru South`.
- **Districts split from an older one** likewise carry their own name only since the source
  adopted it. Sri Sathya Sai (Andhra Pradesh) has reports from May 2026; before that its mandis
  were reported under the undivided `Anantapur`.
- **Districts the source lists and Farmess did not have** are added to the district list when
  the source's mandis place them clearly (Markapuram and Polavaram in Andhra Pradesh).
- **States with nothing recent.** Jharkhand's newest report in the history is from 2023 and
  Sikkim's from 2010; Ladakh, Lakshadweep, and Dadra and Nagar Haveli and Daman and Diu have
  no rows at all. No price can be shown there.
- **States where only some districts report.** In the hill states the source has mandis in a
  few districts only: 5 of Manipur's 16, 2 of Mizoram's 11, 12 of Nagaland's 17, 7 of
  Uttarakhand's 13. Chennai has had no report since 2014. A district with no mandi of its own
  gets the state's reports instead (the panel says so).

## How it stays safe and within limits

- **Only the server writes prices.** Rows are saved by the database function
  `ingest_market_observations`, which requires a token derived from `FARMESS_SERVER_SECRET`
  (only its SHA-256 hash is stored in the database) and validates every row: lengths, dates not
  in the future, non-negative prices, minimum ≤ modal ≤ maximum. A signed-in user cannot insert
  or change a price directly.
- **One fetch per crop and area at a time.** `claim_market_import` records a claim; a second
  person searching the same crop and district does not start a second fetch. While a district
  with nothing saved is being fetched, the state's claim is held as well, so the larger state
  fetch cannot start alongside it; it is used only if the district turns out to have no mandi.
- **"Slow down" answers are waited out.** When data.gov.in answers HTTP 429, the fetch waits
  5, 10, 20, 30, 45 and 60 seconds between tries (about three minutes in all) before giving up.
- **Retries are spaced out** by outcome: complete 3 hours, stopped at the time limit 1 minute,
  rate-limited 3 minutes, source unreachable 5 minutes, could not save 15 minutes, nothing at
  the source 24 hours.
- **Progress is saved as it arrives**, so a rate limit or the 300-second function limit never
  loses what was already fetched. Rows of the oldest date in a batch are held back until the
  next page, so conflicting duplicate prices for one mandi, variety and day are still withheld.
- Every save writes an audit row to `market_data_ingestion_runs`
  (source "OGD India / AGMARKNET (automatic)"), visible to admins.

- **Visitors are limited.** A visitor's fetch runs for at most 90 seconds, saves no weather, and
  one server instance lets visitors start at most 40 fetches an hour, one visitor 6 in ten minutes
  (told apart by a hash of the network address that is kept in memory only).

The fetch runs after the response has been sent (`after()` in the route handler). A member's runs
with their own sign-in token, and row-level security applies as for any of their requests. A
visitor's runs with no sign-in: the import functions refuse every call that does not carry the
server's token, so opening them to the public role lets the Farmess server work for a visitor and
lets nobody else do anything.

## What the person sees

The price-trend panel calls `POST /api/market-history/ensure`, shows
"Fetching Tomato prices for Jammu from data.gov.in…", and refreshes itself as rows arrive.
It says what is actually happening, never just "fetching":

| Situation                                       | What the panel says                                                        |
| ----------------------------------------------- | -------------------------------------------------------------------------- |
| A fetch is running                              | Fetching, and how many reports are saved so far                            |
| data.gov.in answered "slow down"                | That it was asked to slow down and keeps trying                            |
| No mandi in the district for this crop          | That the rest of the state is being fetched instead                        |
| The fetch gave up on a rate limit or an error   | Why, and in about how many minutes it tries again                          |
| The fetch stopped at its time limit             | How many reports are saved and that it carries on in about a minute        |
| Nothing at the source for the crop in the state | That data.gov.in has no reports for it in the last four months             |
| The page has been open for 20 minutes           | How many reports are saved; the rest is fetched the next time it is opened |
| Nothing is missing, the area is read again      | That data.gov.in is being checked for newer reports                        |
| A visitor's fetch cannot be started             | That the newest reports may not be saved yet and signing in fetches them   |

The reply of `ensure` carries this in `runs` (`running`, `rate_limited`, `no_data`, …, with
`retryInSeconds` and `slowedDown`). It is what the answering server instance remembers about
the latest fetch, so it can be empty on another instance; the panel then falls back to a
general "fetching" message for a few minutes. The claims in the database stay the source of
truth for what may start.

## Files

- `src/lib/market-data/auto-import.ts`: rules and the import loop (tested).
- `src/lib/market-data/auto-import-server.ts`: claims, background job, today's prices,
  district names.
- `src/features/market-data/fetch-progress.ts`: what the panel says and when it asks again
  (tested).
- `src/lib/location/india.ts`: district-name matching and the checked source names (tested).
- `src/lib/market-data/history-import.ts`: what a refresh reads (the 90-day recheck, then older
  days); shared with the admin import (tested).
- `src/app/api/market-history/ensure/route.ts`: status and trigger.
- `supabase/migrations/20261127023511_farmess_auto_import_weather_ratings_sessions.sql` and
  `20261127050021_farmess_offer_fix_and_current_price_ingest.sql`: database functions.

## Note on speed

The public sample key from data.gov.in returns 10 rows per request and is shared by everyone who
tries the API, so it is sometimes refused. Measured on 27 Nov 2026 with that key, one crop for
one district (Bitter gourd, East Champaran, 254 reports in the last year): first prices saved
after 8 seconds, the whole year after 57 seconds. A whole state takes several minutes and may
need more than one run. With a personal key from data.gov.in → My Account in
`DATA_GOV_IN_API_KEY` (Vercel and `.env.local`), each request returns far more rows and the same
fetch takes seconds. The live search of today's prices also shows at most 10 rows on the sample
key.

The project has used its own key since 4 Dec 2026. Measured that day with it:

| What was asked for                                  | Sample key         | Own key                        |
| --------------------------------------------------- | ------------------ | ------------------------------ |
| Today's reports, one request                        | 10 of 243          | all 243                        |
| Rows in one history request                         | 10                 | 1,000                          |
| A year of tomato history, Jammu district (199 kept) | about 100 requests | 1 request, 1.7 seconds         |
| A year of tomato history, Jammu and Kashmir (1,251) | about 200 requests | 2 requests, 3.6 seconds        |
| Live search without filters, on the live site       | 10 rows, 7 mandis  | 100 rows, 48 mandis, 15 states |

A changed variable in Vercel reaches the live site only with a new deployment: the key was saved
at 8:58 am and took effect with the redeploy at 9:09 am. Early in the day only some mandis have
reported (243 rows at 9 am), so a morning search shows fewer rows than an evening one.
