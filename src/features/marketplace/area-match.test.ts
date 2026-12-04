import assert from "node:assert/strict";
import test from "node:test";
import { areasMatch, composeArea } from "./area-match.ts";

test("an area chosen from the dropdowns matches the same place typed by hand", () => {
  assert.equal(areasMatch("Jammu, Jammu and Kashmir", "Jammu"), true);
  assert.equal(areasMatch("Narwal, Jammu, Jammu and Kashmir", "Narwal mandi, Jammu"), true);
  assert.equal(areasMatch("Jammu, Jammu and Kashmir", "Narwal mandi Jammu"), true);
  assert.equal(areasMatch("Jammu district, Jammu & Kashmir", "jammu"), true);
  assert.equal(areasMatch("  PATNA ", "patna"), true);
});

test("sharing only the state does not make two areas the same", () => {
  assert.equal(areasMatch("Kathua, Jammu and Kashmir", "Jammu, Jammu and Kashmir"), false);
  assert.equal(
    areasMatch("Kathua, Jammu and Kashmir", "Jammu"),
    false,
    "Jammu is not Jammu and Kashmir",
  );
  assert.equal(areasMatch("Pune, Maharashtra", "Nashik, Maharashtra"), false);
  assert.equal(areasMatch("Pune", "Nashik"), false);
});

test("different states never match, even with the same town name", () => {
  assert.equal(areasMatch("Aurangabad, Bihar", "Aurangabad, Maharashtra"), false);
  assert.equal(
    areasMatch("Aurangabad, Bihar", "Aurangabad"),
    true,
    "no state on one side: the town decides",
  );
});

test("an area that names only a state covers every place in it", () => {
  assert.equal(areasMatch("Punjab", "Ludhiana, Punjab"), true);
  assert.equal(areasMatch("Punjab", "Ludhiana"), false, "nothing says Ludhiana is in Punjab here");
  assert.equal(areasMatch("Delhi", "New Delhi, Delhi"), true);
  assert.equal(areasMatch("Punjab", "Haryana"), false);
});

test("part of a word is not a match, and empty areas match nothing", () => {
  assert.equal(areasMatch("Ram", "Rampur"), false);
  assert.equal(areasMatch("Rampur", "Rampur Road, Bareilly"), true);
  assert.equal(areasMatch("", "Jammu"), false);
  assert.equal(areasMatch(null, "Jammu"), false);
  assert.equal(areasMatch("Jammu", undefined), false);
});

test("an area is written most local first, without repeats or stray spaces", () => {
  assert.equal(
    composeArea("Narwal", "Jammu", "Jammu and Kashmir"),
    "Narwal, Jammu, Jammu and Kashmir",
  );
  assert.equal(composeArea("", "Jammu", "Jammu and Kashmir"), "Jammu, Jammu and Kashmir");
  assert.equal(composeArea(" jammu ", "Jammu", "Jammu and Kashmir"), "jammu, Jammu and Kashmir");
  assert.equal(composeArea("  New   Market ", "Patna", "Bihar"), "New Market, Patna, Bihar");
  assert.equal(composeArea("", "", ""), "");
});
