import assert from "node:assert/strict";
import test from "node:test";

import { clearlyBeatsBaseline, SKILL_MARGIN } from "./forecast-skill.ts";

const repeat = (value: number, count: number) => Array<number>(count).fill(value);

test("a model clearly and consistently ahead is shown", () => {
  assert.equal(clearlyBeatsBaseline(repeat(80, 20), repeat(100, 20)), true);
});

test("being ahead by a rupee is not enough", () => {
  // 1% better over the whole test: within the noise.
  assert.equal(clearlyBeatsBaseline(repeat(99, 20), repeat(100, 20)), false);
  // Exactly at the margin is still not "more than".
  assert.equal(clearlyBeatsBaseline(repeat(100 * (1 - SKILL_MARGIN), 20), repeat(100, 20)), false);
  assert.equal(clearlyBeatsBaseline(repeat(97, 20), repeat(100, 20)), true);
});

test("a model ahead overall but behind in one half of the test is not shown", () => {
  // Far ahead early, behind lately: the lead is not holding.
  const model = [...repeat(50, 10), ...repeat(110, 10)];
  assert.equal(clearlyBeatsBaseline(model, repeat(100, 20)), false);
  // Behind early, far ahead lately: one good run does not make it reliable either.
  assert.equal(clearlyBeatsBaseline([...model].reverse(), repeat(100, 20)), false);
});

test("too few tested reports, a tie, or a broken number never pass", () => {
  assert.equal(clearlyBeatsBaseline(repeat(10, 5), repeat(100, 5)), false);
  assert.equal(clearlyBeatsBaseline(repeat(100, 20), repeat(100, 20)), false);
  assert.equal(clearlyBeatsBaseline(repeat(0, 20), repeat(0, 20)), false);
  assert.equal(clearlyBeatsBaseline([...repeat(80, 19), Number.NaN], repeat(100, 20)), false);
  assert.equal(clearlyBeatsBaseline([], []), false);
});

test("an odd number of tested reports is split with the extra one in the later half", () => {
  // 7 reports: halves of 3 and 4. Ahead in both.
  assert.equal(clearlyBeatsBaseline(repeat(90, 7), repeat(100, 7)), true);
  // Behind only in the first three.
  assert.equal(clearlyBeatsBaseline([120, 120, 120, 40, 40, 40, 40], repeat(100, 7)), false);
});
