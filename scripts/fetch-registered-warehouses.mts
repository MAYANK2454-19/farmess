// Takes a dated copy of the list of warehouses registered with the Warehousing
// Development and Regulatory Authority (WDRA), the government regulator, and
// writes src/lib/logistics/registered-warehouses.json.
//
//   node --experimental-strip-types scripts/fetch-registered-warehouses.mts          every state
//   node --experimental-strip-types scripts/fetch-registered-warehouses.mts "Punjab"  only these states (others are kept)
//
// Source: https://wdra.gov.in/registered-wh-public, the public "List of
// Registered Warehouses". It is read the way a person reads it: the page is
// opened, a state is chosen, and the table that comes back is saved. Two
// requests per state, with a pause between states. Nothing is added to what
// the regulator publishes; a row the script cannot understand is left out and
// counted.
//
// The app shows these to farmers looking for storage (see
// docs/REGISTERED_STORAGE.md), always with the date this copy was taken.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const india = await import(pathToFileURL(`${process.cwd()}/src/lib/location/india.ts`).href);
const parser = await import(
  pathToFileURL(`${process.cwd()}/src/lib/logistics/registered-warehouses.ts`).href
);

const PAGE = "https://wdra.gov.in/registered-wh-public";
const OUT = path.join("src", "lib", "logistics", "registered-warehouses.json");
const USER_AGENT = "Mozilla/5.0 (compatible; registered-warehouse-list-reader)";
const PAUSE_MS = 1500;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type Session = { cookies: string; action: string; select: string; hidden: [string, string][] };

/** Opens the page and finds the form, the list of states and the session it needs. */
async function open(): Promise<{ session: Session; states: { id: string; name: string }[] }> {
  const response = await fetch(PAGE, {
    headers: { "User-Agent": USER_AGENT, Accept: "text/html" },
  });
  if (!response.ok) throw new Error(`The WDRA page answered HTTP ${response.status}.`);
  const cookies = (response.headers.getSetCookie?.() ?? [])
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
  const html = await response.text();
  const form = html.match(
    /<form[^>]*action="([^"]*processWarehouseListReport[^"]*)"[^>]*>([\s\S]*?)<\/form>/,
  );
  if (!form) throw new Error("The state form was not found on the WDRA page.");
  const select = form[2].match(/<select[^>]*name="([^"]+)"[^>]*>([\s\S]*?)<\/select>/);
  if (!select) throw new Error("The list of states was not found on the WDRA page.");
  const states = [...select[2].matchAll(/<option[^>]*value="(\d+)"[^>]*>([^<]+)<\/option>/g)].map(
    (match) => ({ id: match[1], name: match[2].trim() }),
  );
  const hidden = [...form[2].matchAll(/<input[^>]*type="hidden"[^>]*>/g)]
    .map((match): [string, string] => [
      match[0].match(/name="([^"]+)"/)?.[1] ?? "",
      match[0].match(/value="([^"]*)"/)?.[1] ?? "",
    ])
    .filter(([name]) => name);
  return {
    session: { cookies, action: form[1].replace(/&amp;/g, "&"), select: select[1], hidden },
    states,
  };
}

async function readState(session: Session, stateId: string): Promise<string> {
  const body = new URLSearchParams(session.hidden);
  body.set(session.select, stateId);
  const response = await fetch(session.action, {
    method: "POST",
    redirect: "follow",
    headers: {
      "User-Agent": USER_AGENT,
      Accept: "text/html",
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: session.cookies,
      Referer: PAGE,
    },
    body,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

const wanted = process.argv.slice(2).map((name) => india.canonicalState(name) ?? name);
const previous = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : null;
const keep = wanted.length > 0 && previous;
// Only warehouses marked active are kept; how many are registered in all is kept as a count.
const states: Record<string, { status: string }[]> = keep ? previous.states : {};
const registered: Record<string, number> = keep ? previous.registered : {};
// The date in India, where the list is published.
const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

const { session, states: listed } = await open();
let current = session;
let skippedRows = 0;
const unknownStates: string[] = [];
for (const entry of listed) {
  // WDRA writes "The Dadra And Nagar Haveli And Daman And Diu".
  const state = india.canonicalState(entry.name.replace(/^The\s+/i, ""));
  if (!state) {
    unknownStates.push(entry.name);
    continue;
  }
  if (wanted.length > 0 && !wanted.includes(state)) continue;
  await sleep(PAUSE_MS);
  let html: string | null = null;
  for (let attempt = 0; attempt < 3 && html === null; attempt += 1) {
    try {
      html = await readState(current, entry.id);
      if (!html.includes("resultTableId")) {
        // The session ran out: open the page again and ask once more.
        html = null;
        current = (await open()).session;
        await sleep(PAUSE_MS);
      }
    } catch {
      await sleep(PAUSE_MS * 3);
    }
  }
  if (html === null) {
    console.log(`${state}: could not be read; the earlier copy is kept`);
    if (previous?.states?.[state] && !states[state]) {
      states[state] = previous.states[state];
      registered[state] = previous.registered?.[state] ?? previous.states[state].length;
    }
    continue;
  }
  const { warehouses, skipped } = parser.parseWdraTable(html, state);
  skippedRows += skipped;
  states[state] = warehouses.filter((item: { status: string }) => item.status === "active");
  registered[state] = warehouses.length;
  console.log(`${state}: ${warehouses.length} registered, ${states[state].length} active`);
}

const names = Object.keys(states).sort((a, b) => a.localeCompare(b));
const total = names.reduce((sum, name) => sum + states[name].length, 0);
// One warehouse per line: small, and a later copy shows up as a readable diff.
const lines = names.map((name) => {
  const rows = states[name].map((item) => `   ${JSON.stringify(item)}`).join(",\n");
  return `  ${JSON.stringify(name)}: [${rows ? `\n${rows}\n  ` : ""}]`;
});
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(
  OUT,
  [
    "{",
    ` "source": ${JSON.stringify("Warehousing Development and Regulatory Authority (WDRA), List of Registered Warehouses")},`,
    ` "sourceUrl": ${JSON.stringify(PAGE)},`,
    ` "readOn": ${JSON.stringify(today)},`,
    ` "registered": ${JSON.stringify(Object.fromEntries(names.map((name) => [name, registered[name] ?? states[name].length])))},`,
    ' "states": {',
    lines.join(",\n"),
    " }",
    "}",
    "",
  ].join("\n"),
);
console.log(`\n${total} active warehouses in ${names.length} states and union territories`);
if (skippedRows > 0) console.log(`${skippedRows} row(s) could not be understood and were left out`);
if (unknownStates.length > 0) console.log(`States not recognised: ${unknownStates.join(", ")}`);
