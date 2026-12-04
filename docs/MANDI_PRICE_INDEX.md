# Mandi price index and "what you keep" comparison

Two things were added to **Market Prices** on 4 Dec 2026, for farmers, buyers and visitors alike:

1. A **price index** on every search: the latest reported price of the crop at every mandi of the
   state, nearest first, with the lowest, usual (modal) and highest price side by side.
2. A **comparison window** that opens from any mandi on the index: what a load would leave after
   transport and every charge if it were sold there, and the same load at the other mandis, ranked.
   A buyer sees the same sums the other way round: what a load costs in all.

## Why the index reads the source directly

During the final presentation a search showed prices up to 22 September while data.gov.in already
had December prices for the same mandi. The trend chart is drawn from prices Farmess has saved, and
saved prices are only as new as the last fetch (see
[AUTOMATIC_PRICE_FETCH.md](./AUTOMATIC_PRICE_FETCH.md) for what was wrong with the fetch and how it
was fixed). The index does not depend on that: it is read from data.gov.in at the moment it is asked
for, so it shows what the source holds now, for a crop or area nobody has looked up before, and for a
visitor without an account.

`GET /api/market-index?crop=&state=&district=` reads, for one crop in one state:

| Read                                              | Why                                                       |
| ------------------------------------------------- | --------------------------------------------------------- |
| The newest 1,000 rows of the daily history list   | The latest report of every mandi, usually up to yesterday |
| Today's list (the current-day resource)           | Reports sent in today                                     |
| Reports saved in Farmess for the last 30 days     | Mandis the two requests did not reach; the fallback       |
| The chosen district on its own, when it is absent | A large state's newest 1,000 rows may skip a district     |

The readings are cached for 15 minutes for each crop and state, and one server instance starts at
most 20 new readings a minute. If data.gov.in cannot be read, the saved reports are shown and the
page says so.

## How a mandi's line is worked out

- A mandi's renamed listings are joined (`mandi-key.ts`), and only its **latest day** is used. When
  the same day is in several sources, today's list wins over the history list, which wins over the
  saved copy.
- **Lowest** and **highest** are the lowest minimum and highest maximum reported that day across
  the varieties reported. **Usual (modal)** is the modal price, or the average of the varieties'
  modal prices when there are several.
- A mandi whose latest report is more than 30 days old is left off and counted in the note below
  the list.
- **Against the average**: mandis that reported within 7 days of the newest report are compared
  with the average of their modal prices ("8% above average"). Older reports are listed but not
  compared.

## Nearest first

When a district is chosen, its own mandis come first and the rest follow by distance. The distance
is between district centres:

- the **road distance** from the routing service already used for transport (HeiGIT
  openrouteservice), for the 45 nearest districts;
- otherwise the straight line plus 30%, the usual allowance for roads.

Both are rounded to 5 km and called approximate on the page. District centres come from weather
already saved for the district, else from OpenStreetMap, which allows one lookup a second: for a
state with many districts the first answer comes without some distances and the page asks again
every few seconds while they are worked out.

With only a state chosen there are no distances, and the page asks for the district.

## The comparison window

Opened with **See what you keep** (or **See what it costs** in the buyer workspace). All sums are
done in the browser (`trade-costs.ts`); nothing about the person's load is sent to the server.

For the chosen mandi:

| Line                              | How it is worked out                                        |
| --------------------------------- | ----------------------------------------------------------- |
| Sale value                        | quantity × the usual, lowest or highest reported price      |
| Transport                         | trips × distance × vehicle hire per km, both ways if ticked |
| Loading and unloading             | rupees per quintal × quantity                               |
| Bags, crates and packing          | rupees per quintal × quantity                               |
| Market fee, commission            | percent of what is actually sold (bought, for a buyer)      |
| Weighing and other mandi charges  | rupees per quintal × quantity                               |
| Weight or quality lost on the way | percent of the sale value                                   |
| **Left after costs**              | sale value less all of the above, and the same per quintal  |

Trips are the quantity divided by what one vehicle carries, rounded up. The distance is the one the
person enters; otherwise the index's distance, or the "own district" distance for a mandi in their
district. A mandi whose distance is not known is shown with "Transport not counted" and ranked last.

Then the same load at every other mandi, ranked by what is left per quintal (lowest cost per quintal
for a buyer), with the difference from the chosen mandi. Only the price and the distance change
between rows.

**Ways to keep more** are worked out from the same figures: a mandi that leaves more after costs,
what sharing the vehicle would save when the load does not fill it, how far the highest reported
price is above the usual one (grading), and what each 1% of loss costs.

### The starting values are assumptions

| Cost                              | Starting value |
| --------------------------------- | -------------- |
| Quantity                          | 10 quintals    |
| Vehicle hire                      | ₹20 per km     |
| One vehicle carries               | 12 quintals    |
| Paid for the way back             | yes            |
| Distance to an own-district mandi | 15 km          |
| Loading and unloading             | ₹20 a quintal  |
| Bags, crates and packing          | ₹20 a quintal  |
| Market fee                        | 1%             |
| Commission                        | 2%             |
| Weighing and other mandi charges  | ₹5 a quintal   |
| Weight or quality lost on the way | 2%             |

These are general figures chosen so that the comparison shows something useful at once. They are
**not** rates published by any mandi: market fees and commission differ by state and crop, and in
many states the buyer pays them. The window says so, every figure can be changed, and the person's
own figures are remembered on their device. They should be reviewed with someone who sells in the
mandis concerned before being presented as typical.

## What it does not do

- It compares mandis of one state. A farmer near a state border does not yet see the mandis across
  it.
- Distances are between district centres, not from the farmer's village to the mandi gate.
- A reported price is what the mandi recorded that day. It is not an offer and not a forecast.

## Files

- `src/lib/market-data/price-index.ts`: the index rules (tested).
- `src/lib/market-data/price-index-server.ts`: reading the source, saved reports, distances.
- `src/lib/market-data/trade-costs.ts`: costs, ranking and tips (tested).
- `src/app/api/market-index/route.ts`: the public endpoint.
- `src/features/market-data/mandi-price-index.tsx`, `net-price-window.tsx`: the page.
