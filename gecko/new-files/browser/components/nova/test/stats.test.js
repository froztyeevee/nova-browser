// Node tests for the New Tab statistics helpers: node --test stats.test.js
/* global require */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const stats = require("../content/stats-core.js");

test("locale detection picks Swedish only for Swedish tags", () => {
  assert.equal(stats.detectLocale(["sv-SE", "en-US"]), "sv");
  assert.equal(stats.detectLocale(["en-US", "sv-SE"]), "en");
  assert.equal(stats.detectLocale([]), "en");
  assert.equal(stats.normalizeLocale("SV"), "sv");
  assert.equal(stats.normalizeLocale(undefined), "en");
});

test("every Swedish string has an English source key", () => {
  for (const key of Object.keys(stats.STRINGS.sv)) {
    assert.ok(key in stats.STRINGS.en, `${key} exists in en`);
  }
  for (const key of Object.keys(stats.STRINGS.en)) {
    assert.ok(key in stats.STRINGS.sv, `${key} exists in sv`);
    assert.notEqual(stats.STRINGS.sv[key], "", `${key} is translated`);
  }
  assert.equal(stats.t("sv", "today"), "I dag");
  assert.equal(stats.t("en", "today"), "Today");
  assert.equal(
    stats.t("en", "partialNote", { count: 5 }),
    "5 blocked requests could not be attributed to a list and are only included in the total."
  );
  assert.equal(
    stats.t("sv", "partialNote", { count: 5 }),
    "5 blockerade förfrågningar kunde inte tillskrivas en lista och ingår bara i summan."
  );
});

test("number formatting is locale aware", () => {
  assert.equal(stats.formatCount(12345, "en"), "12,345");
  // Swedish groups with a (non-breaking) space.
  assert.equal(stats.formatCount(12345, "sv").replace(/\s/g, " "), "12 345");
  assert.equal(stats.formatCount(0, "en"), "0");
  assert.equal(stats.formatCount("nope", "en"), "0");
});

test("large formatted values keep every digit and separator", () => {
  assert.equal(stats.formatCount(1234567890, "en"), "1,234,567,890");
  assert.equal(
    stats.formatCount(1234567890, "sv").replace(/\s/g, " "),
    "1 234 567 890"
  );
  assert.equal(stats.formatCount(999999999999999, "en"), "999,999,999,999,999");
  // Huge but finite counts still format instead of turning into exponents.
  assert.ok(!stats.formatCount(Number.MAX_SAFE_INTEGER, "en").includes("e"));
});

test("range totals use the supplied real days", () => {
  const days = [];
  for (let i = 1; i <= 30; i++) {
    days.push({
      day: `2026-12-${String(i).padStart(2, "0")}`,
      network: i,
      ads: 0,
      trackers: 0,
      cosmetic: 1,
      cookies: 0,
    });
  }
  assert.equal(stats.totalsFor(days, "today").network, 30);
  assert.equal(
    stats.totalsFor(days, "7").network,
    30 + 29 + 28 + 27 + 26 + 25 + 24
  );
  assert.equal(stats.totalsFor(days, "30").network, 465);
  assert.equal(stats.totalsFor(days, "all").network, 465);
  assert.equal(stats.totalsFor([], "7").network, 0);
});

test("graph bars normalize the newest days", () => {
  const days = [
    { day: "a", network: 0, cosmetic: 0, cookies: 0 },
    { day: "b", network: 10, cosmetic: 0, cookies: 0 },
    { day: "c", network: 0, cosmetic: 5, cookies: 0 },
  ];
  const bars = stats.graphBars(days, 2);
  assert.equal(bars.length, 2);
  assert.equal(bars[0].day, "b");
  assert.equal(bars[0].ratio, 1);
  assert.equal(bars[1].day, "c");
  assert.equal(bars[1].ratio, 0.5);
  assert.equal(stats.graphBars([], 10).length, 0);
});

test("count-up respects reduced motion and never overshoots", () => {
  assert.equal(stats.shouldAnimate(true, false), true);
  assert.equal(stats.shouldAnimate(true, true), false);
  assert.equal(stats.shouldAnimate(false, false), false);
  assert.equal(stats.countUpValue(0, 100, 0), 0);
  assert.equal(stats.countUpValue(0, 100, 1), 100);
  assert.equal(stats.countUpValue(0, 100, 2), 100);
  assert.equal(
    stats.countUpValue(100, 50, 0.5),
    50,
    "a decrease jumps to the target"
  );
  const midway = stats.countUpValue(0, 100, 0.5);
  assert.ok(midway > 0 && midway < 100);
  assert.equal(stats.easeOutCubic(0), 0);
  assert.equal(stats.easeOutCubic(1), 1);
});

test("attribution is only reported when a list matched", () => {
  assert.equal(stats.attribution({ network: 5 }), null);
  const complete = stats.attribution({ network: 5, ads: 2, trackers: 3 });
  assert.deepEqual(complete, { ads: 2, trackers: 3, other: 0, complete: true });
  const partial = stats.attribution({ network: 9, ads: 2, trackers: 3 });
  assert.deepEqual(partial, { ads: 2, trackers: 3, other: 4, complete: false });
});
