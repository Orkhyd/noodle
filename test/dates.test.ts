import assert from "node:assert/strict";
import { test } from "node:test";
import { periodOf, shortDate, since } from "../src/dates.ts";

const at = (iso: string) => Date.parse(iso);
const now = at("2026-12-22T10:00:00+01:00"); // a Tuesday

test("projects are grouped by week, then by month", () => {
  assert.equal(periodOf(at("2026-12-21T00:10:00+01:00"), now), "Cette semaine");
  assert.equal(periodOf(at("2026-12-20T23:50:00+01:00"), now), "La semaine dernière");
  assert.equal(periodOf(at("2026-12-14T00:10:00+01:00"), now), "La semaine dernière");
  assert.equal(periodOf(at("2026-12-13T23:50:00+01:00"), now), "Plus tôt en décembre");
  assert.equal(periodOf(at("2026-11-30T12:00:00+01:00"), now), "Novembre 2026");
});

test("days change at midnight in Paris, also in summer", () => {
  const summer = at("2026-07-08T00:30:00+02:00");
  assert.equal(shortDate(at("2026-07-07T23:30:00+02:00"), summer), "hier");
  assert.equal(shortDate(at("2026-07-08T00:05:00+02:00"), summer), "aujourd'hui");
});

test("dates read naturally in a sentence", () => {
  assert.equal(since(at("2026-12-16T10:00:00+01:00"), now), "depuis le 16 décembre");
  assert.equal(since(at("2026-12-21T10:00:00+01:00"), now), "depuis hier");
  assert.equal(since(at("2026-12-22T08:00:00+01:00"), now), "depuis tout à l'heure");
  assert.equal(shortDate(at("2025-12-16T10:00:00+01:00"), now), "16 décembre 2025");
});
