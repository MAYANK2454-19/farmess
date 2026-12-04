import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  isUsable,
  nearbyWarehouses,
  parseWdraDate,
  parseWdraTable,
  type RegisteredWarehouse,
  type RegisteredWarehouseList,
} from "./registered-warehouses.ts";

const PAGE = `
<table id="resultTableId" class="table">
 <thead><tr><th>WHM Name</th><th>WH Name</th><th>WH ID</th><th>Address</th><th>District</th><th>State</th>
 <th>Capacity(in MT)</th><th>Registration Date</th><th>Registration Valid Upto</th><th>Contact No.</th><th>Status</th><th>Remarks</th></tr></thead>
 <tbody>
  <tr><td>MAS AGRO FRESH</td><td>M A S AGRO FRESH</td><td>7187198</td><td>355 KWH, INDUSTRIAL GROWTH CENTRE,
     LASIPORA, J &amp; K</td><td>Pulwama</td><td>Jammu And Kashmir</td><td>6318</td><td>06-Jan-2026</td><td>05-Jan-2031</td><td>8493996876</td><td>Active</td><td></td></tr>
  <tr><td>Alpine Agro Services</td><td>Alpine Agro Services</td><td>7049943</td><td>Rakh Shilvat Sumbal</td><td>Bandipora</td><td>Jammu And Kashmir</td><td>17,500</td><td>26-Mar-2025</td><td>25-Mar-2030</td><td>9469174033</td><td>Active</td><td></td></tr>
  <tr><td>Old Store</td><td>Old Store</td><td>4000001</td><td>Lasipora</td><td>Pulwama</td><td>Jammu And Kashmir</td><td>900</td><td>01-Jan-2020</td><td>31-Dec-2024</td><td>01933-222333</td><td>Inactive</td><td>Registration expired</td></tr>
  <tr><td>No ID</td><td>No ID</td><td></td><td>Somewhere</td><td>Pulwama</td><td>Jammu And Kashmir</td><td>5</td><td>01-Jan-2026</td><td>01-Jan-2031</td><td>12</td><td>Active</td><td></td></tr>
  <tr><td>MAS AGRO FRESH</td><td>Copy of a row</td><td>7187198</td><td>x</td><td>Pulwama</td><td>Jammu And Kashmir</td><td>1</td><td>06-Jan-2026</td><td>05-Jan-2031</td><td>8493996876</td><td>Active</td><td></td></tr>
 </tbody>
</table>`;

test("dates are read as the regulator writes them", () => {
  assert.equal(parseWdraDate("29-Oct-2026"), "2026-10-29");
  assert.equal(parseWdraDate(" 5-jan-2031 "), "2031-01-05");
  assert.equal(parseWdraDate("31-Feb-2026"), null);
  assert.equal(parseWdraDate("2026-10-29"), null);
  assert.equal(parseWdraDate(""), null);
});

test("the table is read row by row, and rows that cannot be understood are counted, not guessed", () => {
  const { warehouses, skipped } = parseWdraTable(PAGE, "Jammu and Kashmir");
  assert.equal(skipped, 2); // one without an ID, one repeating an ID
  assert.deepEqual(
    warehouses.map((item) => item.id),
    ["7049943", "7187198", "4000001"],
  );
  const mas = warehouses.find((item) => item.id === "7187198");
  assert.deepEqual(mas, {
    id: "7187198",
    name: "M A S AGRO FRESH",
    operator: "MAS AGRO FRESH",
    address: "355 KWH, INDUSTRIAL GROWTH CENTRE, LASIPORA, J & K",
    district: "Pulwama",
    districtKey: "Pulwama",
    capacityTonnes: 6318,
    registeredOn: "2026-01-06",
    validUntil: "2031-01-05",
    phone: "8493996876",
    status: "active",
    remarks: null,
  });
  assert.equal(warehouses.find((item) => item.id === "7049943")?.capacityTonnes, 17500);
  const old = warehouses.find((item) => item.id === "4000001");
  assert.equal(old?.status, "inactive");
  assert.equal(old?.phone, "01933-222333");
  assert.equal(old?.remarks, "Registration expired");
  // A page without the table gives nothing, not an error.
  assert.deepEqual(parseWdraTable("<html></html>", "Punjab"), { warehouses: [], skipped: 0 });
});

function warehouse(overrides: Partial<RegisteredWarehouse>): RegisteredWarehouse {
  return {
    id: "1",
    name: "Store",
    operator: "Store",
    address: "Road",
    district: "Pulwama",
    districtKey: "Pulwama",
    capacityTonnes: 1000,
    registeredOn: "2026-01-01",
    validUntil: "2031-01-01",
    phone: "9000000000",
    status: "active",
    remarks: null,
    ...overrides,
  };
}

const LIST: RegisteredWarehouseList = {
  source: "WDRA",
  sourceUrl: "https://wdra.gov.in/registered-wh-public",
  readOn: "2026-12-04",
  registered: { "Jammu and Kashmir": 9 },
  states: {
    "Jammu and Kashmir": [
      warehouse({ id: "a", name: "Small Pulwama", capacityTonnes: 500 }),
      warehouse({ id: "b", name: "Large Pulwama", capacityTonnes: 6000 }),
      warehouse({
        id: "c",
        name: "Bandipora store",
        district: "Bandipora",
        districtKey: "Bandipora",
      }),
      warehouse({ id: "d", name: "Anantnag store", district: "Anantnag", districtKey: "Anantnag" }),
      warehouse({ id: "e", name: "Ran out", validUntil: "2026-11-30" }),
    ],
  },
};

test("the farmer's own district comes first, largest warehouse first", () => {
  const found = nearbyWarehouses(
    LIST,
    { state: "jammu and kashmir", district: "Pulwama" },
    "2026-12-04",
  );
  assert.equal(found.state, "Jammu and Kashmir");
  assert.equal(found.district, "Pulwama");
  assert.deepEqual(
    found.inDistrict.map((item) => item.id),
    ["b", "a"],
  );
  assert.deepEqual(
    found.elsewhere.map((item) => item.id),
    ["d", "c"],
  );
  assert.equal(found.readOn, "2026-12-04");
});

test("a registration that has run out since the copy was taken is not shown", () => {
  assert.equal(isUsable(warehouse({ validUntil: "2026-12-04" }), "2026-12-04"), true);
  assert.equal(isUsable(warehouse({ validUntil: "2026-12-03" }), "2026-12-04"), false);
  assert.equal(isUsable(warehouse({ status: "inactive" }), "2026-12-04"), false);
  const found = nearbyWarehouses(
    LIST,
    { state: "Jammu and Kashmir", district: "Pulwama" },
    "2026-12-04",
  );
  assert.ok(!found.inDistrict.some((item) => item.id === "e"));
  // 9 registered in the state, 4 usable today.
  assert.equal(found.notUsable, 5);
});

test("a district with none, a state with none and no state at all are all plain answers", () => {
  const noneHere = nearbyWarehouses(
    LIST,
    { state: "Jammu and Kashmir", district: "Jammu" },
    "2026-12-04",
  );
  assert.equal(noneHere.inDistrict.length, 0);
  assert.equal(noneHere.elsewhere.length, 4);
  const wholeState = nearbyWarehouses(LIST, { state: "Jammu and Kashmir" }, "2026-12-04");
  assert.equal(wholeState.district, null);
  assert.equal(wholeState.elsewhere.length, 4);
  const empty = nearbyWarehouses(LIST, { state: "Sikkim", district: "Gangtok" }, "2026-12-04");
  assert.equal(empty.inDistrict.length + empty.elsewhere.length, 0);
  assert.equal(nearbyWarehouses(LIST, { state: null }, "2026-12-04").state, null);
});

test("the saved copy of the regulator's list is complete and well formed", () => {
  const saved = JSON.parse(
    readFileSync(new URL("./registered-warehouses.json", import.meta.url), "utf8"),
  ) as RegisteredWarehouseList;
  assert.match(saved.readOn, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(saved.sourceUrl, "https://wdra.gov.in/registered-wh-public");
  const all = Object.values(saved.states).flat();
  assert.ok(all.length > 1000, "expected a few thousand warehouses");
  const ids = new Set<string>();
  for (const [state, list] of Object.entries(saved.states)) {
    assert.ok(saved.registered[state] >= list.length, `${state}: more active than registered`);
    for (const item of list) {
      assert.match(item.id, /^\d+$/);
      assert.ok(!ids.has(`${state}|${item.id}`), `${state}: warehouse ${item.id} is listed twice`);
      ids.add(`${state}|${item.id}`);
      assert.ok(
        item.name && item.district,
        `${state}: warehouse ${item.id} has no name or district`,
      );
      assert.equal(item.status, "active");
      if (item.validUntil) assert.match(item.validUntil, /^\d{4}-\d{2}-\d{2}$/);
      if (item.capacityTonnes !== null) assert.ok(item.capacityTonnes > 0);
    }
  }
});
