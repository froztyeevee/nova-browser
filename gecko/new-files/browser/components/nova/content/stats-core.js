/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* global module */
/* Ported from the Nova web app so the shared implementation style stays in sync. */
/* eslint-disable curly, jsdoc/require-param, no-control-regex, no-nested-ternary */

/* Nova New Tab statistics helpers.
 *
 * Pure functions shared by app.js and the node tests in stats.test.js: locale
 * strings, locale-aware number formatting, day aggregation, graph scaling and
 * the count-up animation math. They never touch the DOM.
 */
(function (root, factory) {
  "use strict";
  const core = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = core;
    return;
  }
  root.NovaStats = core;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const STRINGS = {
    en: {
      statistics: "Statistics",
      today: "Today",
      blocked: "Trackers & ads blocked",
      hidden: "Advertising elements hidden",
      cookies: "Cookie notices hidden",
      ads: "Ads",
      trackers: "Trackers",
      other: "Other / unattributed",
      dashboardTitle: "Shields statistics",
      rangeToday: "Today",
      range7: "7 days",
      range30: "30 days",
      rangeAll: "All time",
      dailyActivity: "Daily activity",
      last30: "Showing the last 30 days",
      noData: "Nothing blocked yet",
      reset: "Reset statistics…",
      resetQuestion:
        "Delete all stored Shields statistics for this profile? This cannot be undone.",
      cancel: "Cancel",
      confirmReset: "Reset",
      close: "Close",
      attributedNote:
        "Ads and trackers are attributed by filter-list category.",
      partialNote:
        "{count} blocked requests could not be attributed to a list and are only included in the total.",
      collectionOff: "Statistics collection is off",
      unavailable: "Statistics unavailable",
      privateNote:
        "Private session: totals stay in memory and are cleared when the window closes.",
      localNote: "Stored locally in this profile. Never sent anywhere.",
      managedInSettings:
        "What is shown can be changed in Settings → Appearance.",
      chooseMetrics: "Choose metrics in Settings",
      allTime: "All time",
      elementsHidden: "Elements hidden",
      cookieNotices: "Cookie notices hidden",
      day: "day",
      privateSession: "Private session",
      sessionCounters: "This window",
    },
    sv: {
      statistics: "Statistik",
      today: "I dag",
      blocked: "Spårare och annonser blockerade",
      hidden: "Dolda annonselement",
      cookies: "Dolda cookiebesked",
      ads: "Annonser",
      trackers: "Spårare",
      other: "Övrigt / ej tillskrivet",
      dashboardTitle: "Shields-statistik",
      rangeToday: "I dag",
      range7: "7 dagar",
      range30: "30 dagar",
      rangeAll: "All tid",
      dailyActivity: "Daglig aktivitet",
      last30: "Visar de senaste 30 dagarna",
      noData: "Inget blockerat ännu",
      reset: "Återställ statistik…",
      resetQuestion:
        "Radera all sparad Shields-statistik för den här profilen? Det går inte att ångra.",
      cancel: "Avbryt",
      confirmReset: "Återställ",
      close: "Stäng",
      attributedNote:
        "Annonser och spårare tillskrivs via filterlistans kategori.",
      partialNote:
        "{count} blockerade förfrågningar kunde inte tillskrivas en lista och ingår bara i summan.",
      collectionOff: "Insamling av statistik är avstängd",
      unavailable: "Statistiken är inte tillgänglig",
      privateNote:
        "Privat session: siffrorna finns bara i minnet och raderas när fönstret stängs.",
      localNote: "Sparas lokalt i den här profilen. Skickas aldrig någonstans.",
      managedInSettings: "Vad som visas ändras i Inställningar → Utseende.",
      chooseMetrics: "Välj mätvärden i Inställningar",
      allTime: "All tid",
      elementsHidden: "Dolda element",
      cookieNotices: "Dolda cookiebesked",
      day: "dag",
      privateSession: "Privat session",
      sessionCounters: "Detta fönster",
    },
  };

  /** "sv" for any Swedish tag, otherwise "en". */
  function normalizeLocale(value) {
    return String(value || "")
      .toLowerCase()
      .startsWith("sv")
      ? "sv"
      : "en";
  }

  /** First usable language tag, English when the list is empty. */
  function detectLocale(languages) {
    for (const language of Array.isArray(languages) ? languages : [languages]) {
      if (String(language || "").trim()) return normalizeLocale(language);
    }
    return "en";
  }

  function t(locale, key, vars) {
    const table = STRINGS[normalizeLocale(locale)];
    let text = table[key] ?? STRINGS.en[key] ?? key;
    for (const [name, value] of Object.entries(vars || {})) {
      text = text.replaceAll(`{${name}}`, String(value));
    }
    return text;
  }

  /** Locale-aware grouping: en "12,345", sv "12 345". */
  function formatCount(value, locale) {
    const number = Number(value) || 0;
    try {
      return new Intl.NumberFormat(
        normalizeLocale(locale) === "sv" ? "sv-SE" : "en-US"
      ).format(number);
    } catch {
      return String(number);
    }
  }

  function emptyDay(day) {
    return { day, network: 0, ads: 0, trackers: 0, cosmetic: 0, cookies: 0 };
  }

  function sumDays(days) {
    const total = emptyDay("");
    for (const day of Array.isArray(days) ? days : []) {
      total.network += Number(day.network) || 0;
      total.ads += Number(day.ads) || 0;
      total.trackers += Number(day.trackers) || 0;
      total.cosmetic += Number(day.cosmetic) || 0;
      total.cookies += Number(day.cookies) || 0;
    }
    total.day = "";
    return total;
  }

  function lastDays(days, count) {
    const list = Array.isArray(days) ? days : [];
    return list.slice(Math.max(0, list.length - count));
  }

  /** Totals for one dashboard range over the supplied daily rows. */
  function totalsFor(days, range) {
    if (range === "today") return sumDays(lastDays(days, 1));
    if (range === "7") return sumDays(lastDays(days, 7));
    if (range === "30") return sumDays(lastDays(days, 30));
    return sumDays(days);
  }

  function dayEvents(day) {
    return (
      (Number(day.network) || 0) +
      (Number(day.cosmetic) || 0) +
      (Number(day.cookies) || 0)
    );
  }

  /** Normalized bars for the graph: newest `maxBars` days, oldest first. */
  function graphBars(days, maxBars) {
    const limit = Math.max(1, Number(maxBars) || 30);
    const slice = lastDays(days, limit);
    const values = slice.map(dayEvents);
    const max = Math.max(1, ...values);
    return slice.map((day, index) => ({
      day: String(day.day || ""),
      value: values[index],
      ratio: values[index] / max,
    }));
  }

  function easeOutCubic(progress) {
    const clamped = Math.min(1, Math.max(0, Number(progress) || 0));
    return 1 - Math.pow(1 - clamped, 3);
  }

  function shouldAnimate(setting, reducedMotion) {
    return !!setting && !reducedMotion;
  }

  /** Interpolated display value; never overshoots the target. */
  function countUpValue(from, to, progress) {
    const start = Number(from) || 0;
    const end = Number(to) || 0;
    if (end <= start) return end;
    return Math.round(start + (end - start) * easeOutCubic(progress));
  }

  /** Ads/trackers split, or null when no block carried attribution. */
  function attribution(total) {
    const source = total || {};
    const ads = Number(source.ads) || 0;
    const trackers = Number(source.trackers) || 0;
    const network = Number(source.network) || 0;
    if (ads + trackers === 0) return null;
    return {
      ads,
      trackers,
      other: Math.max(0, network - ads - trackers),
      complete: network - ads - trackers <= 0,
    };
  }

  return {
    STRINGS,
    normalizeLocale,
    detectLocale,
    t,
    formatCount,
    emptyDay,
    sumDays,
    lastDays,
    totalsFor,
    graphBars,
    easeOutCubic,
    shouldAnimate,
    countUpValue,
    attribution,
  };
});
