/**
 * Warehouses registered with the Warehousing Development and Regulatory
 * Authority (WDRA), the government regulator of warehouses in India.
 *
 * Farmess keeps a dated copy of WDRA's public list (taken by
 * scripts/fetch-registered-warehouses.mts) and shows a farmer the ones in
 * their district and state. These warehouses are not Farmess members: the
 * farmer contacts them directly, with the details the regulator publishes.
 * Nothing is added to those details, and a registration that has run out
 * since the copy was taken is not shown.
 */

import { canonicalDistrict, canonicalState } from "../location/india.ts";

export type RegisteredWarehouse = {
  /** WDRA's warehouse ID. */
  id: string;
  name: string;
  /** The warehouseman: the person or firm the registration is in the name of. */
  operator: string;
  address: string;
  /** District as WDRA writes it. */
  district: string;
  /** The same district as Farmess lists it, when the name can be matched. */
  districtKey: string | null;
  /** Registered capacity in tonnes. */
  capacityTonnes: number | null;
  /** YYYY-MM-DD */
  registeredOn: string | null;
  validUntil: string | null;
  /** Contact number published by WDRA. */
  phone: string | null;
  status: "active" | "inactive";
  remarks: string | null;
};

export type RegisteredWarehouseList = {
  source: string;
  sourceUrl: string;
  /** The day the copy was taken, YYYY-MM-DD. */
  readOn: string;
  /** How many warehouses WDRA lists for each state in all, active or not. */
  registered: Record<string, number>;
  /** The active warehouses by state, under the state names Farmess uses. */
  states: Record<string, RegisteredWarehouse[]>;
};

const MONTHS: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};

/** "29-Oct-2026" -> "2026-10-29"; anything else -> null. */
export function parseWdraDate(value: string): string | null {
  const match = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(value.trim());
  if (!match) return null;
  const month = MONTHS[match[2].toLowerCase()];
  if (!month) return null;
  const iso = `${match[3]}-${month}-${match[1].padStart(2, "0")}`;
  const time = Date.parse(`${iso}T00:00:00.000Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === iso ? iso : null;
}

function cellText(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/\s+/g, " ")
    .trim();
}

/** A contact number as published, kept only if it could be a phone number. */
function phoneOrNull(value: string): string | null {
  const cleaned = value.replace(/[^\d+\-/, ]/g, "").trim();
  const digits = cleaned.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 13 ? cleaned : null;
}

/**
 * The rows of WDRA's result table for one state. Columns, as the page has
 * them: warehouseman, warehouse, ID, address, district, state, capacity in
 * tonnes, registration date, valid up to, contact number, status, remarks.
 * A row without an ID or a name is counted as skipped, never guessed at.
 */
export function parseWdraTable(
  html: string,
  state: string,
): { warehouses: RegisteredWarehouse[]; skipped: number } {
  const table = /<table[^>]*id="resultTableId"[\s\S]*?<\/table>/.exec(html)?.[0] ?? "";
  const warehouses: RegisteredWarehouse[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  for (const row of table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells = [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((cell) =>
      cellText(cell[1]),
    );
    if (cells.length === 0) continue; // the heading row
    const [operator, name, id, address, district, , capacity, registered, valid, phone, status] =
      cells;
    if (cells.length < 11 || !/^\d+$/.test(id ?? "") || !(name || operator) || seen.has(id)) {
      skipped += 1;
      continue;
    }
    seen.add(id);
    const tonnes = Number((capacity ?? "").replace(/,/g, ""));
    warehouses.push({
      id,
      name: name || operator,
      operator: operator || name,
      address: address ?? "",
      district: district ?? "",
      districtKey: district ? canonicalDistrict(state, district) : null,
      capacityTonnes: Number.isFinite(tonnes) && tonnes > 0 ? tonnes : null,
      registeredOn: parseWdraDate(registered ?? ""),
      validUntil: parseWdraDate(valid ?? ""),
      phone: phoneOrNull(phone ?? ""),
      status: /^active$/i.test(status ?? "") ? "active" : "inactive",
      remarks: cells[11] ? cells[11] : null,
    });
  }
  warehouses.sort((a, b) => a.district.localeCompare(b.district) || a.name.localeCompare(b.name));
  return { warehouses, skipped };
}

export type NearbyWarehouses = {
  state: string | null;
  district: string | null;
  source: string;
  sourceUrl: string;
  readOn: string;
  /** Usable warehouses in the chosen district, largest first. */
  inDistrict: RegisteredWarehouse[];
  /** Usable warehouses in the rest of the state, by district, largest first. */
  elsewhere: RegisteredWarehouse[];
  /** Registered in the state but not shown: marked inactive, or the registration has run out. */
  notUsable: number;
};

/** Active on the list and still within its registration period on `today`. */
export function isUsable(warehouse: RegisteredWarehouse, today: string): boolean {
  return (
    warehouse.status === "active" &&
    (warehouse.validUntil === null || warehouse.validUntil >= today)
  );
}

/**
 * Registered warehouses for a farmer's area: their own district first, then
 * the rest of the state. "Near" is by district, because the regulator's list
 * gives an address and a district, not a map position.
 */
export function nearbyWarehouses(
  list: RegisteredWarehouseList,
  area: { state: string | null | undefined; district?: string | null },
  today: string,
): NearbyWarehouses {
  const state = area.state ? (canonicalState(area.state) ?? area.state.trim()) : null;
  const district =
    state && area.district?.trim() ? (canonicalDistrict(state, area.district) ?? null) : null;
  const typed = area.district?.trim().toLowerCase() ?? "";
  const all = state ? (list.states[state] ?? []) : [];
  const usable = all.filter((warehouse) => isUsable(warehouse, today));
  const bySize = (a: RegisteredWarehouse, b: RegisteredWarehouse) =>
    (b.capacityTonnes ?? 0) - (a.capacityTonnes ?? 0) || a.name.localeCompare(b.name);
  const here = (warehouse: RegisteredWarehouse) =>
    (district !== null && warehouse.districtKey === district) ||
    (typed !== "" && warehouse.district.trim().toLowerCase() === typed);

  return {
    state,
    district: district ?? (area.district?.trim() || null),
    source: list.source,
    sourceUrl: list.sourceUrl,
    readOn: list.readOn,
    inDistrict: usable.filter(here).sort(bySize),
    elsewhere: usable
      .filter((warehouse) => !here(warehouse))
      .sort((a, b) => a.district.localeCompare(b.district) || bySize(a, b)),
    notUsable: Math.max(0, ((state && list.registered[state]) || all.length) - usable.length),
  };
}
