"use client";

import { useEffect, useState } from "react";
import { StateDistrictSelect } from "@/features/location/state-district-select";
import type { NearbyWarehouses, RegisteredWarehouse } from "@/lib/logistics/registered-warehouses";

type Answer = NearbyWarehouses & { elsewhereTotal: number };

function dateLabel(value: string | null) {
  if (!value) return "not stated";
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

const tonnes = (value: number | null) =>
  value === null ? "Capacity not stated" : `${new Intl.NumberFormat("en-IN").format(value)} tonnes`;

function WarehouseCard({ warehouse, state }: { warehouse: RegisteredWarehouse; state: string }) {
  const place = [warehouse.address, warehouse.district, state].filter(Boolean).join(", ");
  const digits = warehouse.phone?.replace(/[^\d+]/g, "") ?? "";
  return (
    <li className="registered-store">
      <div className="registered-store-main">
        {/* Names and addresses are shown exactly as the regulator publishes them. */}
        <h4 data-no-translate>{warehouse.name}</h4>
        {warehouse.operator && warehouse.operator !== warehouse.name ? (
          <p className="registered-store-operator">
            Run by <span data-no-translate>{warehouse.operator}</span>
          </p>
        ) : null}
        <p className="registered-store-address" data-no-translate>
          {warehouse.address}
        </p>
        <dl className="registered-store-facts">
          <div>
            <dt>District</dt>
            <dd data-no-translate>{warehouse.district}</dd>
          </div>
          <div>
            <dt>Registered capacity</dt>
            <dd>{tonnes(warehouse.capacityTonnes)}</dd>
          </div>
          <div>
            <dt>Registration valid until</dt>
            <dd>{dateLabel(warehouse.validUntil)}</dd>
          </div>
          <div>
            <dt>WDRA warehouse ID</dt>
            <dd>{warehouse.id}</dd>
          </div>
        </dl>
      </div>
      <div className="registered-store-actions">
        {digits ? (
          <a className="button button-primary" href={`tel:${digits}`}>
            Call {warehouse.phone}
          </a>
        ) : (
          <span className="form-help">No contact number is published.</span>
        )}
        <a
          className="button button-secondary"
          href={`https://www.openstreetmap.org/search?query=${encodeURIComponent(place)}`}
          target="_blank"
          rel="noreferrer"
        >
          Find on map
        </a>
      </div>
    </li>
  );
}

/**
 * Warehouses registered with WDRA, the government regulator, in the farmer's
 * district and state. They are not Farmess members, so storage is asked for by
 * phone; everything the regulator publishes is shown first.
 */
export function RegisteredStorage() {
  const [area, setArea] = useState({ state: "", district: "" });
  const [answer, setAnswer] = useState<{ key: string; data?: Answer; error?: string } | null>(null);
  const [showAll, setShowAll] = useState(false);
  const key = `${area.state}|${area.district}`;

  // Start from the area saved in the profile.
  useEffect(() => {
    let active = true;
    fetch("/api/profile", { headers: { Accept: "application/json" }, cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload: { profile?: { state?: string | null; district?: string | null } } | null) => {
        if (!active) return;
        const state = payload?.profile?.state?.trim() ?? "";
        if (state) setArea({ state, district: payload?.profile?.district?.trim() ?? "" });
      })
      .catch(() => {
        // The area can still be chosen by hand.
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!area.state) return;
    let active = true;
    const params = new URLSearchParams({ state: area.state });
    if (area.district) params.set("district", area.district);
    fetch(`/api/logistics/registered-storage?${params.toString()}`, { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json()) as Answer & { error?: string };
        if (!response.ok)
          throw new Error(data.error ?? "Registered warehouses could not be loaded.");
        if (active) setAnswer({ key, data });
      })
      .catch((error: unknown) => {
        if (active) {
          setAnswer({
            key,
            error:
              error instanceof Error ? error.message : "Registered warehouses could not be loaded.",
          });
        }
      });
    return () => {
      active = false;
    };
  }, [area.state, area.district, key]);

  const current = answer?.key === key ? answer : null;
  const data = current?.data;
  const elsewhere = data ? (showAll ? data.elsewhere : data.elsewhere.slice(0, 6)) : [];

  return (
    <section className="panel registered-storage" aria-labelledby="registered-storage-heading">
      <div className="panel-header">
        <div>
          <p className="eyebrow">Government-registered storage</p>
          <h2 className="panel-title" id="registered-storage-heading">
            Registered warehouses near you
          </h2>
          <p className="panel-caption">
            Warehouses registered with WDRA, the government regulator of warehousing. They are not
            Farmess members yet, so you ask for storage by phone, with their registration details in
            front of you.
          </p>
        </div>
      </div>

      <div className="registered-storage-area">
        <StateDistrictSelect
          idPrefix="registered-storage"
          state={area.state}
          district={area.district}
          onChange={(next) => {
            setArea(next);
            setShowAll(false);
          }}
          labelClassName="form-field"
          labelTextClassName="form-label"
          selectClassName="form-control"
        />
      </div>

      {!area.state ? (
        <div className="empty-state">
          <p className="empty-copy">Choose your state and district to see registered warehouses.</p>
        </div>
      ) : !current ? (
        <div className="empty-state">
          <p className="empty-copy" role="status">
            Loading registered warehouses…
          </p>
        </div>
      ) : current.error ? (
        <p className="form-alert service-alert" role="alert">
          {current.error}
        </p>
      ) : data ? (
        <>
          <h3 className="registered-storage-group">
            {data.district
              ? `In ${data.district} district: ${data.inDistrict.length}`
              : `Choose a district to see the ones closest to you`}
          </h3>
          {data.district && data.inDistrict.length === 0 ? (
            <p className="registered-storage-none">
              WDRA lists no active registered warehouse in this district. The nearest ones are in
              the districts below.
            </p>
          ) : null}
          {data.inDistrict.length > 0 ? (
            <ul className="registered-store-list">
              {data.inDistrict.map((warehouse) => (
                <WarehouseCard key={warehouse.id} warehouse={warehouse} state={data.state ?? ""} />
              ))}
            </ul>
          ) : null}

          {data.elsewhereTotal > 0 ? (
            <>
              <h3 className="registered-storage-group">
                {`Elsewhere in ${data.state}: ${data.elsewhereTotal}`}
              </h3>
              <ul className="registered-store-list">
                {elsewhere.map((warehouse) => (
                  <WarehouseCard
                    key={warehouse.id}
                    warehouse={warehouse}
                    state={data.state ?? ""}
                  />
                ))}
              </ul>
              {!showAll && data.elsewhere.length > elsewhere.length ? (
                <button
                  type="button"
                  className="button button-secondary registered-storage-more"
                  onClick={() => setShowAll(true)}
                >
                  {`Show ${data.elsewhere.length - elsewhere.length} more`}
                </button>
              ) : null}
            </>
          ) : data.inDistrict.length === 0 ? (
            <p className="registered-storage-none">
              WDRA lists no active registered warehouse in this state.
            </p>
          ) : null}

          <p className="registered-storage-source">
            {`Source: WDRA list of registered warehouses, read on ${dateLabel(data.readOn)}. Check availability, charges and the registration with the warehouse before sending produce.`}{" "}
            <a href={data.sourceUrl} target="_blank" rel="noreferrer">
              Open the list on wdra.gov.in
            </a>
          </p>
        </>
      ) : null}
    </section>
  );
}
