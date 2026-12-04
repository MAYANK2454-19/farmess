/**
 * Whether two areas written by people name the same place.
 *
 * A buyer's delivery area now comes from dropdowns ("Narwal, Jammu, Jammu and
 * Kashmir"), a farmer's pickup area is typed ("Narwal mandi, Jammu"), and
 * older records are free text on both sides. Comparing the whole text would
 * almost never match, so areas are compared part by part:
 *
 *  - the parts between commas are compared, ignoring the word "district";
 *  - a part that is only a state name does not make two areas the same, since
 *    "Kathua, Jammu and Kashmir" and "Jammu, Jammu and Kashmir" share only
 *    their state;
 *  - an area that names nothing but a state covers every place in that state;
 *  - two different states never match.
 */

import { canonicalState } from "../../lib/location/india.ts";

function clean(value: string): string {
  return value
    .toLocaleLowerCase("en-IN")
    .replace(/\b(district|dist)\b\.?/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function parts(value: string): { places: string[]; states: string[] } {
  const places: string[] = [];
  const states: string[] = [];
  for (const raw of value.split(/[,;/|]+/)) {
    const state = canonicalState(raw.trim());
    if (state) {
      states.push(clean(state));
      continue;
    }
    const part = clean(raw);
    if (part) places.push(part);
  }
  return { places, states };
}

/** "jammu" is inside "narwal mandi jammu" as a whole word; "ram" is not inside "rampur". */
function wholeWordsInside(longer: string, shorter: string): boolean {
  return shorter.length >= 3 && ` ${longer} `.includes(` ${shorter} `);
}

export function areasMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const x = clean(a);
  const y = clean(b);
  if (!x || !y) return false;
  if (x === y) return true;

  const left = parts(a);
  const right = parts(b);
  const sameState = left.states.some((state) => right.states.includes(state));
  if (left.states.length > 0 && right.states.length > 0 && !sameState) return false;
  // One side names only a state: it covers every place in that state.
  if (left.places.length === 0 || right.places.length === 0) return sameState;
  return left.places.some((p) =>
    right.places.some((q) => p === q || wholeWordsInside(p, q) || wholeWordsInside(q, p)),
  );
}

/** A delivery or pickup area from its pieces, most local first: "Narwal, Jammu, Jammu and Kashmir". */
export function composeArea(place: string, district: string, state: string): string {
  const seen = new Set<string>();
  return [place, district, state]
    .map((piece) => piece.trim().replace(/\s+/g, " "))
    .filter((piece) => {
      const key = piece.toLocaleLowerCase("en-IN");
      if (!piece || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .join(", ");
}
