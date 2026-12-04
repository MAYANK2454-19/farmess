"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Database } from "@/lib/supabase/database.types";
import { ContactCard, type CounterpartyContact } from "@/features/contacts/contact-card";
import { RateForm } from "@/features/ratings/rate-form";
import { RatingBadge } from "@/features/ratings/rating-badge";
import type { RatingSummary } from "@/features/ratings/rating";
import { toKg, tripShare, type TripLoad } from "./shared-trip";

type Listing = Pick<
  Database["public"]["Tables"]["service_listings"]["Row"],
  | "id"
  | "title"
  | "service_type"
  | "service_area"
  | "destination_area"
  | "description"
  | "price_paise"
  | "capacity_quantity"
  | "capacity_unit"
  | "available_from"
  | "available_until"
  | "rate_basis"
  | "service_radius_km"
  | "crop_suitability"
  | "cold_chain_available"
  | "verification_state"
> & { provider_rating?: RatingSummary | null };

type ServiceRequest = Pick<
  Database["public"]["Tables"]["service_requests"]["Row"],
  | "id"
  | "listing_id"
  | "origin_area"
  | "destination_area"
  | "requested_date"
  | "requested_quantity"
  | "unit"
  | "status"
  | "message"
  | "created_at"
> & {
  contact?: CounterpartyContact | null;
  provider_rating?: RatingSummary | null;
  my_stars?: number | null;
  their_stars?: number | null;
};

function formatDate(value: string | null) {
  if (!value) return "Not specified";
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      }).format(date);
}

function formatPrice(value: number | null, basis: string) {
  if (value === null) return "Ask provider for a quote";
  const amount = new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(value / 100);
  return `${amount} · ${basis.replaceAll("_", " ")}`;
}

const rupees = (paise: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(paise / 100);

/** Weights are said in quintal, the unit mandis and farmers use. */
const quintals = (kg: number) => String(Math.round(kg) / 100);

/**
 * What sharing a vehicle means for one farmer's request: who else is on the
 * trip, whether the load fits, and their part of the price. Each sentence is
 * one piece of text so that it is translated whole.
 */
function shareSentences(
  listing: Listing,
  date: string,
  mineKg: number | null,
  others: { kg: number; farmers: number },
): { text: string; over: boolean }[] {
  const lines: { text: string; over: boolean }[] = [];
  const day = formatDate(date);
  if (others.farmers === 0) {
    lines.push({
      text: `You would be the first on ${day}. Other farmers can join the same trip, and a price for the whole trip is then shared by weight.`,
      over: false,
    });
  } else if (mineKg === null) {
    lines.push({
      text: `${others.farmers} farmer(s) have already asked for this vehicle on ${day}, ${quintals(others.kg)} quintal in all. Enter your quantity to see your part of the cost.`,
      over: false,
    });
  }
  if (mineKg === null) return lines;

  const share = tripShare(listing, mineKg, others);
  if (others.farmers > 0) {
    const alone = share.aloneCostPaise;
    const cost = share.costPaise;
    lines.push({
      text:
        share.basis === "trip_price" && cost !== null && alone !== null
          ? `${others.farmers} other farmer(s) have asked for this vehicle on ${day}. Shared by weight, your part of the ${rupees(alone)} trip would be about ${rupees(cost)}.`
          : share.basis === "per_km" && cost !== null && alone !== null
            ? `${others.farmers} other farmer(s) have asked for this vehicle on ${day}. Shared by weight, your part of the ${rupees(alone)} a km rate would be about ${rupees(cost)} a km.`
            : share.basis === "by_weight" && cost !== null
              ? `${others.farmers} other farmer(s) have asked for this vehicle on ${day}. At the listed rate your ${quintals(mineKg)} quintal would cost about ${rupees(cost)}.`
              : `${others.farmers} other farmer(s) have asked for this vehicle on ${day}. The operator quotes the price, so ask for a shared quote in your message.`,
      over: false,
    });
  }
  if (share.fits === false && share.capacityKg !== null) {
    lines.push({
      text: `Together that is ${quintals(share.totalKg)} quintal, more than the ${quintals(share.capacityKg)} quintal this vehicle carries. Ask for less or choose another date.`,
      over: true,
    });
  } else if (share.freeKg !== null && others.farmers > 0) {
    lines.push({
      text: `After your load ${quintals(share.freeKg)} quintal would still be free.`,
      over: false,
    });
  }
  return lines;
}

function ListingCard({
  listing,
  loads,
  onRequested,
}: {
  listing: Listing;
  /** Open trips on this listing, or null when shared-trip details are not available. */
  loads: TripLoad[] | null;
  onRequested: (request: ServiceRequest) => void;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const [originArea, setOriginArea] = useState("");
  const [destinationArea, setDestinationArea] = useState(listing.destination_area ?? "");
  const [date, setDate] = useState("");
  const [quantity, setQuantity] = useState("");
  const [unit, setUnit] = useState("quintal");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");

    const numericQuantity = quantity.trim() ? Number(quantity) : null;
    if (
      quantity.trim() &&
      (!Number.isFinite(numericQuantity) || numericQuantity === null || numericQuantity <= 0)
    ) {
      setError("Enter a valid positive quantity.");
      setPending(false);
      return;
    }

    try {
      const response = await fetch("/api/service-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          listing_id: listing.id,
          origin_area: originArea.trim() || null,
          destination_area: destinationArea.trim() || null,
          requested_date: date || null,
          requested_quantity: numericQuantity,
          unit: numericQuantity === null ? null : unit,
          message: message.trim() || null,
        }),
      });

      const result = (await response.json()) as {
        request?: ServiceRequest;
        error?: string;
      };
      if (!response.ok || !result.request) {
        throw new Error(result.error ?? "Your service request could not be sent.");
      }

      onRequested(result.request);
      setSent(true);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Your service request could not be sent.",
      );
    } finally {
      setPending(false);
    }
  }

  const shared = listing.service_type === "transport" && loads !== null;
  const capacityKg = toKg(listing.capacity_quantity, listing.capacity_unit);
  const onDate = loads?.find((load) => load.date === date) ?? null;
  const mineKg = toKg(quantity.trim() ? Number(quantity) : null, unit);
  const sentences =
    shared && date
      ? shareSentences(listing, date, mineKg, {
          kg: onDate?.requestedKg ?? 0,
          farmers: onDate?.farmers ?? 0,
        })
      : [];

  function joinTrip(tripDate: string) {
    setDate(tripDate);
    if (details.current) details.current.open = true;
  }

  return (
    <article className="service-listing">
      <div className="service-listing-heading">
        <div>
          <p className="eyebrow">
            {listing.service_type === "transport" ? "Transport" : "Storage"}
          </p>
          <h3>{listing.title}</h3>
        </div>
        <strong className="service-price">
          {formatPrice(listing.price_paise, listing.rate_basis)}
        </strong>
      </div>
      <p className="service-area">
        {listing.service_area}
        {listing.destination_area ? ` → ${listing.destination_area}` : ""}
      </p>
      {listing.description ? <p className="service-description">{listing.description}</p> : null}
      <p className="service-availability">
        Available {formatDate(listing.available_from)}
        {listing.available_until ? ` to ${formatDate(listing.available_until)}` : ""}
        {listing.capacity_quantity !== null
          ? ` · Capacity ${listing.capacity_quantity} ${listing.capacity_unit ?? ""}`
          : ""}
        {listing.service_radius_km ? ` · Service radius ${listing.service_radius_km} km` : ""}
      </p>
      <div className="service-listing-tags">
        <RatingBadge summary={listing.provider_rating} label="Provider rating" />
        <span>{listing.verification_state.replaceAll("_", " ")}</span>
        {listing.cold_chain_available ? <span>Cold-chain service</span> : null}
        {listing.crop_suitability.length ? (
          <span>Suitable for {listing.crop_suitability.join(", ")}</span>
        ) : (
          <span>Crop suitability not specified</span>
        )}
      </div>

      {shared ? (
        <div className="shared-trips">
          <h4>Share this vehicle with other farmers</h4>
          {loads.length === 0 ? (
            <p className="form-help">
              Nobody has asked for a date yet. Ask for one below: other farmers can then join the
              same trip, and a price for the whole trip is shared by weight.
            </p>
          ) : (
            <ul className="shared-trip-list">
              {loads.map((load) => {
                const freeKg = capacityKg === null ? null : capacityKg - load.requestedKg;
                return (
                  <li className="shared-trip-row" key={load.date}>
                    <span>
                      <strong>{formatDate(load.date)}</strong>
                      {` · ${load.farmers} farmer(s) · ${quintals(load.requestedKg)} quintal asked`}
                      {freeKg === null
                        ? ""
                        : freeKg > 0
                          ? ` · ${quintals(freeKg)} quintal free`
                          : " · full"}
                    </span>
                    <button type="button" className="text-link" onClick={() => joinTrip(load.date)}>
                      Join this trip
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}

      {sent ? (
        <p className="form-success service-sent" role="status">
          Request sent. You can follow its status under “My requests”.
        </p>
      ) : (
        <details className="service-request-details" ref={details}>
          <summary>Request this service</summary>
          <form className="service-request-form" onSubmit={submit}>
            <label className="form-field">
              <span className="form-label">Collection / origin area</span>
              <input
                className="form-control"
                value={originArea}
                onChange={(event) => setOriginArea(event.target.value)}
                maxLength={160}
                placeholder="Village or market area"
              />
            </label>
            <label className="form-field">
              <span className="form-label">Destination area</span>
              <input
                className="form-control"
                value={destinationArea}
                onChange={(event) => setDestinationArea(event.target.value)}
                maxLength={160}
                placeholder="Where the produce should go"
              />
            </label>
            <label className="form-field">
              <span className="form-label">Requested date</span>
              <input
                className="form-control"
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </label>
            <div className="form-field">
              <span className="form-label">Quantity (optional)</span>
              <div className="service-quantity">
                <input
                  className="form-control"
                  inputMode="decimal"
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                  placeholder="e.g. 10"
                />
                <select
                  className="form-control"
                  value={unit}
                  onChange={(event) => setUnit(event.target.value)}
                  aria-label="Quantity unit"
                >
                  <option value="kg">kg</option>
                  <option value="quintal">quintal</option>
                  <option value="tonne">tonne</option>
                </select>
              </div>
            </div>
            <label className="form-field service-message">
              <span className="form-label">Message (optional)</span>
              <textarea
                className="form-control"
                rows={3}
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                maxLength={1000}
                placeholder="Share details the provider needs to assess your request"
              />
            </label>
            {sentences.map((sentence) => (
              <p
                className={"shared-trip-note service-message" + (sentence.over ? " over" : "")}
                key={sentence.text}
                role="status"
              >
                {sentence.text}
              </p>
            ))}
            {error ? (
              <p className="form-alert" role="alert">
                {error}
              </p>
            ) : null}
            <button className="button button-primary" type="submit" disabled={pending}>
              {pending ? "Sending…" : "Send service request"}
            </button>
          </form>
        </details>
      )}
    </article>
  );
}

export function ServiceRequestBoard() {
  const [listings, setListings] = useState<Listing[]>([]);
  const [requests, setRequests] = useState<ServiceRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [cancelConfirmId, setCancelConfirmId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  /** How full each shared trip is; null when the server cannot say. */
  const [tripLoads, setTripLoads] = useState<TripLoad[] | null>(null);

  /** After a request is sent or cancelled the trips are counted again. */
  async function refreshTripLoads() {
    try {
      const response = await fetch("/api/service-requests", { cache: "no-store" });
      const result = (await response.json()) as { trip_loads?: TripLoad[] | null };
      if (response.ok) setTripLoads(result.trip_loads ?? null);
    } catch {
      // The figures shown stay as they were.
    }
  }

  useEffect(() => {
    let active = true;

    void fetch("/api/service-requests", { cache: "no-store" })
      .then(async (response) => {
        const result = (await response.json()) as {
          listings?: Listing[];
          requests?: ServiceRequest[];
          trip_loads?: TripLoad[] | null;
          error?: string;
        };
        if (!response.ok) {
          throw new Error(result.error ?? "Services could not be loaded.");
        }
        if (active) {
          setListings(result.listings ?? []);
          setRequests(result.requests ?? []);
          setTripLoads(result.trip_loads ?? null);
        }
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(
            loadError instanceof Error ? loadError.message : "Services could not be loaded.",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  function addRequest(request: ServiceRequest) {
    setRequests((current) => [request, ...current]);
    void refreshTripLoads();
  }

  const listingTitle = (id: string) =>
    listings.find((listing) => listing.id === id)?.title ?? "Service listing";

  /** What a farmer is told about sharing the trip their open request is on. */
  function tripLine(request: ServiceRequest): string | null {
    if (!tripLoads || !request.requested_date) return null;
    if (request.status !== "pending" && request.status !== "accepted") return null;
    const listing = listings.find((item) => item.id === request.listing_id);
    if (!listing || listing.service_type !== "transport") return null;
    const load = tripLoads.find(
      (item) => item.listingId === request.listing_id && item.date === request.requested_date,
    );
    const mineKg = toKg(request.requested_quantity, request.unit);
    if (!load || mineKg === null) return null;
    const day = formatDate(request.requested_date);
    if (load.farmers <= 1) {
      return `Nobody else has joined your trip on ${day} yet. If another farmer does, a price for the whole trip is shared by weight.`;
    }
    const share = tripShare(listing, mineKg, {
      kg: Math.max(0, load.requestedKg - mineKg),
      farmers: load.farmers - 1,
    });
    return share.basis === "trip_price" && share.costPaise !== null && share.aloneCostPaise !== null
      ? `Shared trip on ${day}: ${load.farmers} farmers, ${quintals(load.requestedKg)} quintal in all. Your part of the ${rupees(share.aloneCostPaise)} trip is about ${rupees(share.costPaise)} if everyone who asked travels.`
      : `Shared trip on ${day}: ${load.farmers} farmers, ${quintals(load.requestedKg)} quintal in all.`;
  }

  async function cancelRequest(id: string) {
    setCancellingId(id);
    setError("");

    try {
      const response = await fetch("/api/service-requests", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ id, action: "cancel" }),
      });
      const result = (await response.json()) as {
        request?: { id: string; status: string; updated_at: string };
        error?: string;
      };

      if (!response.ok || !result.request) {
        throw new Error(result.error ?? "This service request could not be cancelled.");
      }

      setRequests((current) =>
        current.map((item) => (item.id === id ? { ...item, status: "cancelled" } : item)),
      );
      setCancelConfirmId(null);
      void refreshTripLoads();
    } catch (cancelError) {
      setError(
        cancelError instanceof Error
          ? cancelError.message
          : "This service request could not be cancelled.",
      );
    } finally {
      setCancellingId(null);
    }
  }

  return (
    <div className="service-board">
      <section className="panel" aria-labelledby="service-listings-heading">
        <div className="panel-header">
          <div>
            <h2 className="panel-title" id="service-listings-heading">
              Available services
            </h2>
            <p className="panel-caption">
              Active transport and storage listings from service providers
            </p>
          </div>
        </div>
        {error ? (
          <p className="form-alert service-alert" role="alert">
            {error}
          </p>
        ) : null}
        {loading ? (
          <div className="empty-state">
            <p className="empty-copy" role="status">
              Loading services…
            </p>
          </div>
        ) : listings.length === 0 ? (
          <div className="empty-state">
            <h3 className="empty-title">No active services listed</h3>
            <p className="empty-copy">
              When verified transport and storage providers publish a service, it will appear here.
            </p>
          </div>
        ) : (
          <div className="service-list">
            {listings.map((listing) => (
              <ListingCard
                key={listing.id}
                listing={listing}
                loads={
                  tripLoads
                    ? tripLoads
                        .filter((load) => load.listingId === listing.id)
                        .sort((a, b) => a.date.localeCompare(b.date))
                    : null
                }
                onRequested={addRequest}
              />
            ))}
          </div>
        )}
      </section>

      <section className="panel" aria-labelledby="service-requests-heading">
        <div className="panel-header">
          <div>
            <h2 className="panel-title" id="service-requests-heading">
              My requests
            </h2>
            <p className="panel-caption">{requests.length} request(s) from your account</p>
          </div>
        </div>
        {requests.length === 0 ? (
          <div className="empty-state">
            <h3 className="empty-title">No service requests yet</h3>
            <p className="empty-copy">
              Requests you send to a provider will appear here with their current status.
            </p>
          </div>
        ) : (
          <ul className="service-request-list">
            {requests.map((request) => (
              <li className="service-request-row" key={request.id}>
                <div>
                  <strong>{listingTitle(request.listing_id)}</strong>
                  <span>
                    {request.origin_area ?? "Origin not specified"}
                    {request.destination_area ? ` → ${request.destination_area}` : ""}
                  </span>
                  <time dateTime={request.created_at}>
                    Requested {formatDate(request.created_at.slice(0, 10))}
                  </time>
                  {tripLine(request) ? (
                    <span className="shared-trip-note">{tripLine(request)}</span>
                  ) : null}
                </div>
                <span className={"produce-status produce-status-" + request.status}>
                  {request.status}
                </span>
                <RatingBadge summary={request.provider_rating} label="Provider rating" />
                <ContactCard
                  title="Provider"
                  contact={request.contact}
                  hiddenHint={
                    request.status === "pending"
                      ? "Phone and email are shared once the provider accepts."
                      : "Contact details are shared only for accepted requests."
                  }
                />
                {request.status === "completed" ? (
                  <div className="service-request-rating">
                    {request.my_stars == null ? (
                      <RateForm
                        contextType="service_request"
                        contextId={request.id}
                        who="this provider"
                        onRated={(stars) =>
                          setRequests((current) =>
                            current.map((item) =>
                              item.id === request.id ? { ...item, my_stars: stars } : item,
                            ),
                          )
                        }
                      />
                    ) : (
                      <p className="form-help">
                        You rated this provider {request.my_stars} out of 5.
                      </p>
                    )}
                    {request.their_stars != null ? (
                      <p className="form-help">
                        The provider rated you {request.their_stars} out of 5.
                      </p>
                    ) : null}
                  </div>
                ) : null}
                {request.status === "pending" || request.status === "accepted" ? (
                  <div className="service-request-cancel">
                    {cancelConfirmId === request.id ? (
                      <>
                        <span>Cancel this request?</span>
                        <button
                          type="button"
                          className="button button-secondary"
                          onClick={() => void cancelRequest(request.id)}
                          disabled={cancellingId === request.id}
                        >
                          {cancellingId === request.id ? "Cancelling…" : "Confirm cancel"}
                        </button>
                        <button
                          type="button"
                          className="text-link"
                          onClick={() => setCancelConfirmId(null)}
                          disabled={cancellingId === request.id}
                        >
                          Keep request
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="text-link"
                        onClick={() => setCancelConfirmId(request.id)}
                      >
                        Cancel request
                      </button>
                    )}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
