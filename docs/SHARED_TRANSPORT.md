# Shared transport

Several farmers can send produce on the same vehicle on the same day and split what the trip
costs. A small load that could not justify a vehicle alone can then travel.

## What a trip is

One transport listing on one date. Every open request (waiting or accepted) for that listing and
date travels together. There is no separate "pool" record: a farmer joins a trip by asking for
the same listing on the same date.

## What each person sees

**Farmer** (Transport and storage, under each transport listing):

- "Share this vehicle with other farmers": the dates other farmers have already asked for, how
  many farmers, how much weight, and how much room is left. "Join this trip" fills in that date.
- While filling in the request: who else is on that date, the farmer's part of the price, and
  whether the load still fits the vehicle.
- Under "My requests": the trip the request is on and the farmer's part of the price.

A farmer is told only how many other farmers and how much weight in total. No name, contact,
place or single farmer's quantity is shown.

**Operator** (Requests, "Shared trips" at the top): each trip with two or more open requests,
how full the vehicle would be, each farmer's load and part of the price. Accepting a request
that would take the accepted load past the vehicle's stated capacity is refused with the figures.

## How the cost is split

| Listing's rate                     | What a farmer pays                                                       |
| ---------------------------------- | ------------------------------------------------------------------------ |
| Per trip, or a fixed price         | The trip price in proportion to weight. The parts add up to the price.   |
| Per kg, per quintal or per tonne   | Their own load at the listed rate. Sharing changes nothing.              |
| Per km                             | The per-km rate in proportion to weight. The distance is not known here. |
| Quote required, or no price listed | No figure. The farmer is told to ask for a shared quote.                 |

Example: a tractor-trolley listed at ₹2,000 a trip, 25 quintal. Two farmers have asked for
14 quintal on 6 December. A third asks for 7 quintal: 21 quintal in all, 4 quintal free, and the
third farmer's part is ₹667 instead of ₹2,000.

Figures shown to a farmer count every open request, so they read "about" and "if everyone who
asked travels". Nothing is booked and no money moves through Farmess: the operator accepts each
request, and the farmers pay the operator.

## Where it lives

- `src/features/logistics/shared-trip.ts`: weights, the split by weight, capacity, grouping
  requests into trips (tested in `shared-trip.test.ts`).
- `src/features/logistics/service-request-board.tsx`: the farmer's screen.
- `src/features/operators/operator-request-manager.tsx`: the operator's screen.
- `src/app/api/service-requests/route.ts`: adds `trip_loads` to what a farmer loads.
- `src/app/api/operator/requests/route.ts`: the capacity check on accepting.
- `supabase/migrations/20261203212751_farmess_shared_transport_trip_loads.sql`: the database
  function `transport_trip_loads`, which answers "how many farmers and how much weight" for a
  listing and date. It was applied to the live database on 4 Dec 2026 and checked there: with
  two farmers asking for 7 quintal and 500 kg on one date it answered 2 farmers and 1,200 kg, and
  a signed-out caller gets nothing. On a database without it the farmer's screen leaves the
  shared-trip details out; everything else works.

The earlier `transport-pooling.ts` checks which lots suit a listing (route, dates, crop,
cold chain). It is still not connected to a screen.
