/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* global module */
/* Ported from the Nova web app so the shared implementation style stays in sync. */
/* eslint-disable curly, jsdoc/require-param, no-control-regex, no-nested-ternary */

/* Nova Dashboard Home-widget helpers.
 *
 * Pure functions shared by app.js and the node tests in dashboard.test.js.
 * They only format values the shell already measured: a missing number yields
 * null so the widget can omit it, never a fabricated zero.
 */
(function (root, factory) {
  "use strict";
  const core = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = core;
    return;
  }
  root.NovaDashboard = core;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const MAX_ENTRIES = 3;

  function number(value) {
    if (value === null || value === undefined || value === "") return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  /** "412 MB" for a real MiB measurement, null when it was not measured. */
  function mib(value) {
    const parsed = number(value);
    return parsed === null ? null : `${Math.round(parsed)} MB`;
  }

  /** "7" for a real count, null when it is absent. */
  function count(value) {
    const parsed = number(value);
    return parsed === null ? null : String(Math.round(parsed));
  }

  function sum(first, second) {
    const a = number(first);
    const b = number(second);
    if (a === null || b === null) return null;
    return a + b;
  }

  /**
   * At most three measured entries for the Home widget. Missing values are
   * omitted (the caller shows an honest empty state), a real zero is shown.
   */
  function summaryEntries(input) {
    const stats = (input && input.stats) || {};
    const performance = (input && input.performance) || {};
    const gaming = (input && input.gaming) || {};
    const entries = [];
    const add = (label, value) => {
      if (value === null || entries.length >= MAX_ENTRIES) return;
      entries.push({ label, value });
    };
    add("Nova RAM", mib(performance.working_set_mb));
    add("Browser processes", count(performance.process_count));
    if (stats.available !== false) {
      const today = stats.today || {};
      add("Blocked today", count(today.network));
      add("Hidden today", count(sum(today.cosmetic, today.cookies)));
    }
    if (typeof gaming.active === "boolean") {
      add("Gaming", gaming.active ? "On" : "Off");
    }
    return entries;
  }

  /** Stored-history wording. Private sessions are memory only. */
  function privacyLabel(input) {
    return input && input.private
      ? "Private session · counters stay in memory"
      : "Measured locally · never sent anywhere";
  }

  return {
    MAX_ENTRIES,
    mib,
    count,
    sum,
    summaryEntries,
    privacyLabel,
  };
});
