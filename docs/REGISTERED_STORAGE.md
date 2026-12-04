# Government-registered warehouses

Farmers see the warehouses registered with the Warehousing Development and Regulatory Authority
(WDRA), the government regulator of warehousing, in their district and state, with the details
the regulator publishes: name, address, district, registered capacity, how long the registration
is valid, the WDRA warehouse ID and a contact number.

These warehouses are not Farmess members. A farmer asks for storage by phone, with the
registration details in front of them. Operators who list a service on Farmess are shown
separately, and requests to them go through the platform.

## Where the data comes from

WDRA's public "List of Registered Warehouses", https://wdra.gov.in/registered-wh-public. It has
no API, so Farmess keeps a dated copy:

```powershell
node --experimental-strip-types scripts/fetch-registered-warehouses.mts
node --experimental-strip-types scripts/fetch-registered-warehouses.mts "Punjab" "Haryana"
```

The script opens the page, chooses each state in turn and saves the table that comes back
(two requests a state, with a pause between states). It writes
`src/lib/logistics/registered-warehouses.json`: the warehouses marked active, and for each state
how many are registered in all. Nothing is added to what the regulator publishes; a row the
script cannot understand is left out and counted.

Copy taken on 4 Dec 2026: 7,974 warehouses registered in 36 states and union territories,
3,281 of them active (22 in Jammu and Kashmir).

## What is shown

- The farmer's own district first (largest warehouse first), then the rest of the state.
  "Near" is by district: the list gives an address and a district, not a map position.
- Only warehouses marked active whose registration has not run out on the day of viewing, even
  if it was valid when the copy was taken.
- The date the copy was taken, a link to the list on wdra.gov.in, and a reminder to check
  availability and charges with the warehouse.
- Signed-in people only (`/api/logistics/registered-storage`), because the answer includes the
  published contact numbers.

## Limits

- WDRA's site states no reuse licence. Farmess shows facts the regulator publishes for the
  public, names the source and links to it. Run the script again before relying on the copy.
- The list does not say whether a warehouse is a cold store, what it charges or whether it has
  room. The farmer finds that out by calling.
- Cold stores that are not WDRA-registered are not in it.

Code: `src/lib/logistics/registered-warehouses.ts` (reading the table, choosing what to show;
tested), `src/features/logistics/registered-storage.tsx` (the screen).
