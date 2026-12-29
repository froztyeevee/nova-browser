"use strict";

/* global require */

const test = require("node:test");
const assert = require("node:assert/strict");
const dashboard = require("../content/dashboard-core.js");

test("missing measurements are omitted instead of shown as zero", () => {
  const entries = dashboard.summaryEntries({});
  assert.deepEqual(entries, []);
  assert.equal(dashboard.mib(undefined), null);
  assert.equal(dashboard.mib(null), null);
  assert.equal(dashboard.mib("not a number"), null);
  assert.equal(dashboard.count(NaN), null);
  assert.equal(dashboard.sum(undefined, 3), null);
});

test("a measured zero is a real value", () => {
  assert.equal(dashboard.mib(0), "0 MB");
  assert.equal(dashboard.count(0), "0");
  assert.equal(dashboard.sum(0, 0), 0);
  const stats = {
    available: true,
    today: { network: 0, cosmetic: 0, cookies: 0 },
  };
  const entries = dashboard.summaryEntries({ stats });
  assert.ok(
    entries.some(
      entry => entry.label === "Blocked today" && entry.value === "0"
    )
  );
});

test("real values map to their labels in source order", () => {
  const entries = dashboard.summaryEntries({
    stats: { available: true, today: { network: 12, cosmetic: 3, cookies: 2 } },
    performance: { working_set_mb: 412.4, process_count: 7 },
    gaming: { active: true },
  });
  assert.deepEqual(entries, [
    { label: "Nova RAM", value: "412 MB" },
    { label: "Browser processes", value: "7" },
    { label: "Blocked today", value: "12" },
  ]);
  assert.equal(entries.length, dashboard.MAX_ENTRIES);
});

test("unavailable statistics never become zero", () => {
  const entries = dashboard.summaryEntries({
    stats: { available: false, today: { network: 0 } },
    gaming: { active: false },
  });
  assert.deepEqual(entries, [{ label: "Gaming", value: "Off" }]);
});

test("private sessions are labeled as memory only and normal ones as local", () => {
  assert.match(dashboard.privacyLabel({ private: true }), /Private session/);
  assert.match(dashboard.privacyLabel({ private: true }), /memory/);
  assert.match(dashboard.privacyLabel({ private: false }), /locally/);
  assert.match(dashboard.privacyLabel({}), /locally/);
});

test("gaming state is only shown when the shell supplied it", () => {
  assert.deepEqual(dashboard.summaryEntries({ gaming: {} }), []);
  assert.deepEqual(dashboard.summaryEntries({ gaming: { active: false } }), [
    { label: "Gaming", value: "Off" },
  ]);
});
