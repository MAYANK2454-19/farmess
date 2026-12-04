# Farmess application integration status

This document distinguishes connected application flows from capabilities that still require real data, role provisioning, external verification or end-to-end testing.

## Database and authentication

The team Supabase project contains the core Farmess schema, Postgres/PostGIS functions and RLS policies. The schema includes profiles and consent audit events, produce lots, source-attributed market observations, buyer requirements, offers, service listings and requests, notifications, sales, sale activity, logistics feedback, market ingestion runs, forecast runs/points and forecast review events.

All inspected public tables have RLS enabled. User role checks use trusted Auth `app_metadata`; the browser cannot select its own privileged role. Cookie-based Supabase SSR clients and the Next.js 16 `proxy.ts` refresh flow are used. The server resolves the authenticated session and checks that the profile role matches the trusted role metadata.

The application branch connects the following flows to authenticated server handlers and the Supabase database:

- Sign-up, sign-in, email callback, password recovery, password update and sign-out.
- Farmer-owned produce drafts and inventory reads.
- Buyer requirements, safe published-lot projection, offer creation/history/withdrawal and farmer offer decisions.
- Operator service listing management, provider capacity/availability updates, provider request acceptance/decline and cancellation of accepted requests, plus farmer cancellation of pending or accepted requests.
- Farmer transport/storage discovery and service-request creation.
- Profile preferences, consent audit events, notifications and sale activity.

Writes derive owner, requester, provider and participant identities from the authenticated session. RLS and database constraints remain the final authorization boundary. The buyer API cannot select the farmer's `owner_id` column. Offer creation uses one narrowly scoped `SECURITY DEFINER` RPC, `public.create_buyer_offer`, which checks the trusted buyer role, published-lot state, quantity, unit and expiry; its search path is empty and execution is revoked from PUBLIC/anon. Supabase's security advisor still warns because authenticated users can execute a definer function, so keep this RPC limited to the validated operation and review any changes carefully.

The private `private.ml_model_registry` table is currently in a schema that has no USAGE grant for anon/authenticated and no table SELECT grant for those roles; the service role has access. However, Supabase reports its RLS flag is disabled. Before any client-facing access is added, agree the service/admin policy and enable RLS. The proposed RLS statement is `ALTER TABLE private.ml_model_registry ENABLE ROW LEVEL SECURITY;`; it has deliberately not been applied automatically without agreed policies.

## Market data and price forecasting

- `GET /api/market-prices` uses the server-side market-data adapter and preserves source status/provenance in the response. It needs no sign-in: the public page `/markets` uses it together with `GET /api/market-forecasts`, so anyone can compare reported prices. Today's reports are saved, and a year of history is fetched in the background, only for a signed-in farmer or buyer ([AUTOMATIC_PRICE_FETCH.md](./AUTOMATIC_PRICE_FETCH.md)).
- `POST /api/market-data/refresh` is admin-only. It validates normalized source observations, converts INR to paise, upserts dated records and records an ingestion audit entry. Each request is bounded to 500 records; a validated offset parameter supports incremental historical pages.
- `POST /api/admin/market-history` is admin-only. It imports past prices for a crop and state (optionally district/mandi) for the last 30, 90, 180 or 365 days from data.gov.in's "Variety-wise Daily Market Prices" archive, paced for rate limits; re-runs continue further back. Each run is audited.
- `GET /api/market-forecasts` returns the price trend and, when it passes the back-test, a 7-report forecast for one crop at one mandi, computed from saved observations.
- The live price forecast (`src/lib/market-data/price-forecast.ts`) is Holt's damped-trend smoothing on log modal prices, one step per market report. It needs at least 40 report days for a crop at a mandi, picks its smoothing settings on older reports only, and is tested walk-forward on up to the last 30 reports against the "today's price stays the same" (persistence) baseline. A forecast is shown only if it beats that baseline clearly and consistently (by more than 2% over the test, and in both halves of it; `forecast-skill.ts`); otherwise farmers see the real trend and the reason. Nothing is forecast once the dates a forecast would cover have passed (more than 7 days after the latest report for a mandi that reports daily, never more than 14), nor in the first 40 reports after a break in reporting of more than 30 days, and a report more than 4 times above or below those around it is left out. A second, machine-learning forecast (`src/lib/market-data/ml-forecast.ts`) uses gradient-boosted regression trees trained on every saved crop and mandi in the state (pooled), predicting the change in log price over the next 1-7 reports from recent changes, volatility, season and reporting gaps. Its depth and number of rounds are chosen on a validation period, and it is tested on the target mandi's latest reports against the same baseline; it is shown under the same rule. A third model adds each district's rain and temperature from Open-Meteo ([WEATHER_PRICE_FORECAST.md](./WEATHER_PRICE_FORECAST.md)). Renamed AGMARKNET listings of one mandi are joined before modelling (`mandi-key.ts`).
- `ml/market_forecast/train.py` remains an offline research pipeline (HistGradientBoosting, needs 120 observations per series). It is not used by the live app.

Past prices no longer wait for an admin: they are fetched when a signed-in farmer or buyer looks up a crop for an area. The admin import remains for loading a whole state in advance.

## Locality-aware logistics support

- `GET /api/logistics/discover` requires a signed-in farmer and explicit latitude/longitude supplied after the user chooses to share their location.
- The database function `find_nearby_service_listings` uses PostGIS distance filtering and supports a configurable search radius, transport/storage type, crop, quantity/unit, required date and cold-chain requirement.
- When HEIGIT_API_KEY is configured (it is, in production), Farmess requests one-to-many road distance and driving duration from HeiGIT before ranking, scores proximity on road distance, estimates per-km trip costs and records the route with farmer ratings for the ML ranker. If the key is missing or routing fails, discovery remains available and uses straight-line distance.
- After a farmer chooses a search location, the logistics page can show an Open-Meteo weather snapshot. The public endpoint is for non-commercial evaluation and requires attribution; a paid customer key can be configured for commercial use.
- `src/features/logistics/recommendations.ts` currently uses an explainable `rules-v1` heuristic. It scores proximity, capacity, crop suitability, date, cold chain, provider verification, pricing transparency and service coverage. Each recommendation reports reasons and unknowns; a recommendation is not a confirmed booking.
- `logistics_recommendation_feedback` records a point-in-time feature snapshot and explicit feedback.
- Shared transport: farmers who ask for the same transport listing on the same date travel together. The database function `transport_trip_loads` tells a signed-in user how many farmers and how much weight a trip already has (totals only), `src/features/logistics/shared-trip.ts` splits a whole-trip price by weight, and the operator's accept is refused when it would pass the vehicle's stated capacity ([SHARED_TRANSPORT.md](./SHARED_TRANSPORT.md)). A request is still an ask, not a booking, and no money moves through Farmess.
- Registered storage: `GET /api/logistics/registered-storage` requires sign-in and returns government-registered warehouses for a state and district from a dated copy of WDRA's public list kept in the repository ([REGISTERED_STORAGE.md](./REGISTERED_STORAGE.md)). The farmer contacts the warehouse directly; it is not a Farmess listing and cannot be requested in the app.
- `ml/logistics_ranker/train.py` is an offline candidate model for explicit recommendation usefulness ratings. It requires at least 300 clear non-neutral labels, 30 distinct users and 20 distinct listings, with a chronological evaluation. User and provider IDs are excluded from model features; a candidate is not automatically deployed.

**The logistics ML model is not trained or served.** The database had no provider listings or recommendation feedback when inspected. The live map can only locate active, real provider listings after operators add and maintain their service locations. No local transporter, cold store, availability or price should be invented.

## Buyer-lot matching and net-realisation decisions

Buyer requirement matching is currently deterministic rule-based matching on crop, variety/grade, compatible quantity/unit, locality text and dates. Its response identifies the method as `deterministic-rule-match`; it does not claim a sale probability. Net-realisation comparison remains an explainable calculation from explicit price and cost inputs. Missing costs must remain unknown, not silently become zero.

## Known gaps before production readiness

- Trusted buyer/operator onboarding and invitation, plus an admin/data-steward management workspace.
- Real-user end-to-end verification of sign-up, email delivery, reset links and role-scoped RLS on the team's Supabase Auth configuration.
- A verified directory and onboarding process for transport and storage providers; listing availability must be reconfirmed by the provider.
- Better buyer-lot matching signals and persistent matching/notification campaigns.
- Provider contact disclosure with explicit farmer consent, dispatch/fulfilment milestones and capacity reservation. Farmer and provider cancellation are supported before fulfilment; dispatch/fulfilment evidence and capacity reservation remain outstanding.
- Sale/payment evidence capture beyond the current agreement/activity record. Farmess does not process payments.
- Market-data source availability, permitted API access, regular ingestion and enough validated observations to evaluate forecasts.
- Enough representative logistics feedback and actual service-request outcomes to validate a learning-to-rank model. Explicit preference feedback is not the same as successful service completion.
- Enable RLS and define least-privilege policies for the private model registry before exposing it to any client-facing role.
- Production deployment and full unit, integration, RLS-denial and end-to-end test evidence for this integrated branch.

Do not present any item in this section as a completed live capability until it has been implemented and tested end to end.
