// Unit tests for the short time since a date. Run: yarn test:unit
import { test } from "node:test";
import assert from "node:assert/strict";

import { shortTimeSince } from "../../src/utils/shortTime.js";

const SECOND = 1e3;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2027, 0, 1, 12);

const since = (ms) => shortTimeSince(new Date(NOW - ms), NOW);

test("less than a minute ago is now", () => {
  assert.deepEqual(since(0), { unit: "now", n: 0 });
  assert.deepEqual(since(MINUTE - 1), { unit: "now", n: 0 });
});

test("a date yet to come, by a clock that's off, is now", () => {
  assert.deepEqual(since(-5 * MINUTE), { unit: "now", n: 0 });
});

test("each unit counts whole ones, until there's one of the next", () => {
  for (const [ms, unit, n] of [
    [MINUTE, "minutes", 1],
    [5.9 * MINUTE, "minutes", 5],
    [HOUR - 1, "minutes", 59],
    [HOUR, "hours", 1],
    [DAY - 1, "hours", 23],
    [DAY, "days", 1],
    [2.5 * DAY, "days", 2],
    [365 * DAY - 1, "days", 364],
    [365 * DAY, "years", 1],
    [800 * DAY, "years", 2],
  ]) {
    assert.deepEqual(since(ms), { unit, n }, `${ms} ms`);
  }
});

test("a time in milliseconds will do, and no date has no time", () => {
  assert.deepEqual(shortTimeSince(NOW - HOUR, NOW), { unit: "hours", n: 1 });
  assert.equal(shortTimeSince(null, NOW), null);
  assert.equal(shortTimeSince(new Date(NaN), NOW), null);
});
