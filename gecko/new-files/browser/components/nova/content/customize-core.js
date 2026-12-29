/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* global module */
/* Ported from the Nova web app so the shared implementation style stays in sync. */
/* eslint-disable curly, jsdoc/require-param, no-control-regex, no-nested-ternary */

/* Nova New Tab customization helpers.
 *
 * Pure functions shared by app.js and the node tests in customize.test.js.
 * They mirror the Rust rules in src/customize.rs: a theme is data only, a
 * wallpaper is one local file with a pause policy, the widget layout is a
 * bounded grid and gaming news stays empty until it is enabled.
 */
(function (root, factory) {
  "use strict";
  const core = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = core;
    return;
  }
  root.NovaCustomize = core;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const THEME_SCHEMA_VERSION = 1;
  const THEME_FONT_FAMILIES = {
    system: '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif',
    sans: '"Segoe UI", Arial, Helvetica, sans-serif',
    serif: 'Georgia, "Times New Roman", serif',
    mono: 'Consolas, "Cascadia Mono", monospace',
  };
  const THEME_KEYS = [
    "schema_version",
    "id",
    "name",
    "author",
    "colors",
    "font",
  ];
  const COLOR_KEYS = ["accent", "background", "toolbar", "tab"];
  const FONT_KEYS = ["family", "scale_percent"];

  const WIDGET_IDS = [
    "clock",
    "search",
    "stats",
    "quick_links",
    "recent",
    "frequent",
    "saved_groups",
    "notes",
    "gaming",
    "performance",
    "dashboard",
    "news",
  ];
  const ESSENTIAL_WIDGETS = ["search", "clock"];
  const LAYOUT_COLUMNS = 3;
  const MAX_WIDGET_HEIGHT = 800;
  const STATS_BESIDE_NOTES_MIN_WIDTH = 1100;

  const DEFAULT_VISIBLE = new Set([
    "clock",
    "search",
    "quick_links",
    "stats",
    "notes",
    "saved_groups",
  ]);
  const SOURCE_IDS = ["steam", "xbox", "playstation", "nintendo"];
  const PLATFORMS = ["pc", "xbox", "playstation", "switch"];
  const MAX_NEWS_ITEMS = 100;

  const MIN_COMPACT_TOOLBAR = 28;
  const MAX_COMPACT_TOOLBAR = 44;
  const MIN_COMPACT_TAB = 24;
  const MAX_COMPACT_TAB = 38;
  const MIN_COMPACT_SPACING = 25;
  const MAX_COMPACT_SPACING = 100;

  function clamp(value, min, max) {
    const number = Number(value);
    if (!Number.isFinite(number)) return min;
    return Math.min(max, Math.max(min, number));
  }

  function containsActiveContent(value) {
    const lower = String(value || "").toLowerCase();
    return [
      "<",
      ">",
      "javascript:",
      "vbscript:",
      "data:",
      "http:",
      "https:",
      "url(",
      "expression(",
      "@import",
      "var(",
      "\\",
      "/*",
      "*/",
      "&{",
      "};",
    ].some(needle => lower.includes(needle));
  }

  function validColor(value) {
    const text = String(value || "");
    if (!text.startsWith("#")) return false;
    const hex = text.slice(1);
    return (hex.length === 3 || hex.length === 6) && /^[0-9a-fA-F]+$/.test(hex);
  }

  function validThemeId(value) {
    const text = String(value || "").trim();
    return !!text.length && text.length <= 64 && /^[a-z0-9._-]+$/.test(text);
  }

  function validLabel(value, required) {
    const text = String(value || "").trim();
    if (!text) return !required;
    if (text.length > 60) return false;
    if (/[\u0000-\u001f\u007f]/.test(text)) return false;
    return !containsActiveContent(text);
  }

  /** Validate a theme document. Returns {ok, errors, theme}. */
  function sanitizeTheme(input) {
    const errors = [];
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return {
        ok: false,
        errors: ["Theme must be a JSON object."],
        theme: null,
      };
    }
    for (const key of Object.keys(input)) {
      if (!THEME_KEYS.includes(key))
        errors.push(`Unknown theme field '${key}'.`);
    }
    if (input.schema_version !== THEME_SCHEMA_VERSION) {
      errors.push(
        `Theme schema version ${input.schema_version} is not supported.`
      );
    }
    if (!validThemeId(input.id)) errors.push("Theme id is invalid.");
    if (!validLabel(input.name, true)) errors.push("Theme name is invalid.");
    if (!validLabel(input.author, false))
      errors.push("Theme author is invalid.");
    const colors =
      input.colors && typeof input.colors === "object" ? input.colors : {};
    const colorOut = {};
    for (const key of Object.keys(colors)) {
      if (!COLOR_KEYS.includes(key))
        errors.push(`Unknown theme color '${key}'.`);
    }
    for (const key of COLOR_KEYS) {
      const value = colors[key];
      if (value === undefined) continue;
      if (!validColor(value))
        errors.push(`Theme color '${key}' must be a hex color.`);
      else colorOut[key] = value;
    }
    const font = input.font && typeof input.font === "object" ? input.font : {};
    for (const key of Object.keys(font)) {
      if (!FONT_KEYS.includes(key))
        errors.push(`Unknown theme font field '${key}'.`);
    }
    const family = font.family === undefined ? "system" : font.family;
    if (!Object.hasOwn(THEME_FONT_FAMILIES, family))
      errors.push("Theme font family is not supported.");
    const scale =
      font.scale_percent === undefined ? 100 : Number(font.scale_percent);
    if (!(scale >= 80 && scale <= 130))
      errors.push("Theme text scale must be 80–130%.");
    if (errors.length) return { ok: false, errors, theme: null };
    return {
      ok: true,
      errors: [],
      theme: {
        schema_version: THEME_SCHEMA_VERSION,
        id: String(input.id).trim(),
        name: String(input.name).trim(),
        author: String(input.author || "").trim(),
        colors: colorOut,
        font: { family, scale_percent: scale },
      },
    };
  }

  /** CSS custom properties for a validated theme (never raw input). */
  function themeVars(theme) {
    const result = sanitizeTheme(theme);
    if (!result.ok) return {};
    const vars = {};
    const colors = result.theme.colors;
    if (colors.accent) vars["--accent"] = colors.accent;
    if (colors.background) vars["--bg"] = colors.background;
    if (colors.toolbar) vars["--theme-toolbar"] = colors.toolbar;
    if (colors.tab) vars["--panel"] = colors.tab;
    vars["--theme-font"] = THEME_FONT_FAMILIES[result.theme.font.family];
    vars["--theme-font-scale"] = `${result.theme.font.scale_percent}%`;
    return vars;
  }

  /**
   * Whether an animated wallpaper may play. Mirrors
   * WallpaperSettings::pause_reasons in src/customize.rs, including the order.
   * `context` carries home_visible, gaming_mode, battery_saver, reduced_motion,
   * user_paused.
   */
  function wallpaperPolicy(wallpaper, context) {
    const settings = wallpaper || {};
    const ctx = context || {};
    const reasons = [];
    const localSource =
      typeof settings.source === "string" &&
      (/^[a-zA-Z]:[\\/]/.test(settings.source) ||
        /^data:(image|video)\//.test(settings.source));
    if (
      !settings.enabled ||
      !settings.kind ||
      settings.kind === "none" ||
      !localSource
    ) {
      return { play: false, reasons: ["disabled"] };
    }
    if (ctx.user_paused) reasons.push("user_paused");
    if (settings.autoplay === false) reasons.push("autoplay_off");
    if (!ctx.home_visible && settings.pause_when_hidden !== false)
      reasons.push("hidden");
    if (ctx.gaming_mode && settings.pause_in_gaming !== false)
      reasons.push("gaming");
    if (ctx.battery_saver) reasons.push("battery_saver");
    if (ctx.reduced_motion && settings.reduced_motion !== "keep_playing")
      reasons.push("reduced_motion");
    return { play: reasons.length === 0, reasons };
  }

  /** Numbers only: the shell validates the stored values, this is defense. */
  function wallpaperStyle(wallpaper) {
    const settings = wallpaper || {};
    const brightness = clamp(settings.brightness, 20, 100);
    const blur = clamp(settings.blur, 0, 40);
    return {
      filter: `brightness(${brightness}%) blur(${blur}px)`,
      opacity: settings.enabled ? "1" : "0",
    };
  }

  function defaultLayout() {
    return {
      widgets: WIDGET_IDS.map((id, index) => ({
        id,
        visible: DEFAULT_VISIBLE.has(id),
        order: index,
        column: 0,
        span: LAYOUT_COLUMNS,
        height: 0,
      })),
    };
  }

  /** Whether a stored layout is exactly the built-in arrangement. */
  function isDefaultLayout(layout) {
    const normalized = normalizeLayout(layout);
    const fallback = defaultLayout();
    if (normalized.widgets.length !== fallback.widgets.length) return false;
    return fallback.widgets.every(expected => {
      const actual = normalized.widgets.find(
        widget => widget.id === expected.id
      );
      return (
        !!actual &&
        actual.visible === expected.visible &&
        actual.order === expected.order &&
        actual.column === expected.column &&
        actual.span === expected.span &&
        actual.height === expected.height
      );
    });
  }

  /** Complete a stored layout: known ids once, clamped values, stable order. */
  function normalizeLayout(layout) {
    const widgets = [];
    const input = layout && Array.isArray(layout.widgets) ? layout.widgets : [];
    for (const raw of input) {
      if (
        !raw ||
        !WIDGET_IDS.includes(raw.id) ||
        widgets.some(known => known.id === raw.id)
      )
        continue;
      const column = clamp(raw.column, 0, LAYOUT_COLUMNS - 1);
      widgets.push({
        id: raw.id,
        visible: raw.visible !== false,
        order: clamp(raw.order, 0, 1000),
        column,
        span: clamp(raw.span, 1, LAYOUT_COLUMNS - column),
        height: clamp(raw.height, 0, MAX_WIDGET_HEIGHT),
      });
    }
    // Widgets missing from a stored (possibly older) layout are appended
    // after the ones the user arranged, never inserted between them.
    let nextOrder =
      widgets.reduce((max, widget) => Math.max(max, widget.order), 0) + 1;
    for (const fallback of defaultLayout().widgets) {
      if (!widgets.some(known => known.id === fallback.id)) {
        widgets.push({ ...fallback, order: nextOrder++ });
      }
    }
    // Plain code-unit comparison: localeCompare treats punctuation like "_"
    // differently from Rust's String ordering, and the shell re-normalizes.
    widgets.sort(
      (a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    );
    widgets.forEach((widget, index) => {
      widget.order = index;
    });
    return { widgets };
  }

  function moveWidget(layout, id, toIndex) {
    const next = normalizeLayout(layout);
    const from = next.widgets.findIndex(widget => widget.id === id);
    if (from < 0) return next;
    const [widget] = next.widgets.splice(from, 1);
    const to = clamp(toIndex, 0, next.widgets.length);
    next.widgets.splice(to, 0, widget);
    next.widgets.forEach((entry, index) => {
      entry.order = index;
    });
    return next;
  }

  function resizeWidget(layout, id, span, height) {
    const next = normalizeLayout(layout);
    const widget = next.widgets.find(entry => entry.id === id);
    if (!widget) return next;
    widget.span = clamp(span, 1, LAYOUT_COLUMNS - widget.column);
    widget.height = clamp(height, 0, MAX_WIDGET_HEIGHT);
    return next;
  }

  function setWidgetVisible(layout, id, visible) {
    const next = normalizeLayout(layout);
    const widget = next.widgets.find(entry => entry.id === id);
    if (widget) widget.visible = !!visible;
    return next;
  }

  function resetLayout() {
    return defaultLayout();
  }

  function visibleWidgets(layout) {
    return normalizeLayout(layout)
      .widgets.filter(widget => widget.visible)
      .map(widget => widget.id);
  }

  /**
   * Whether statistics can sit at the bottom of the window: directly below
   * search among the widgets on screen, with every widget full width.
   */
  function statsAnchored(layout, shownIds) {
    const shown = layout.widgets.filter(widget => shownIds.includes(widget.id));
    const searchAt = shown.findIndex(widget => widget.id === "search");
    return (
      searchAt >= 0 &&
      shown[searchAt + 1]?.id === "stats" &&
      shown.every(widget => widget.span === LAYOUT_COLUMNS)
    );
  }

  /**
   * Whether bottom-anchored statistics can share their row with quick notes:
   * notes come directly after them and the page (in unscaled pixels) is wide
   * enough. A hand-sized statistics card could outgrow notes, so it stacks.
   */
  function statsBesideNotes(layout, shownIds, viewWidth) {
    if (!(viewWidth >= STATS_BESIDE_NOTES_MIN_WIDTH)) return false;
    if (!statsAnchored(layout, shownIds)) return false;
    const shown = layout.widgets.filter(widget => shownIds.includes(widget.id));
    const statsAt = shown.findIndex(widget => widget.id === "stats");
    return shown[statsAt + 1]?.id === "notes" && !shown[statsAt].height;
  }

  function layoutValid(layout) {
    const widgets =
      layout && Array.isArray(layout.widgets) ? layout.widgets : [];
    if (widgets.length > WIDGET_IDS.length) return false;
    const seen = new Set();
    for (const widget of widgets) {
      if (!widget || !WIDGET_IDS.includes(widget.id) || seen.has(widget.id))
        return false;
      seen.add(widget.id);
      if (widget.column < 0 || widget.column >= LAYOUT_COLUMNS) return false;
      if (widget.span < 1 || widget.column + widget.span > LAYOUT_COLUMNS)
        return false;
      if (widget.height < 0 || widget.height > MAX_WIDGET_HEIGHT) return false;
    }
    return ESSENTIAL_WIDGETS.every(id => seen.has(id));
  }

  /** Compact metrics, clamped to the same accessible minimums as Rust. */
  function compactMetrics(compact, normal) {
    const base = normal || {};
    const settings = compact || {};
    if (!settings.enabled) {
      return {
        toolbarHeight: base.toolbarHeight,
        tabHeight: base.tabHeight,
        spacing: 100,
      };
    }
    return {
      toolbarHeight: Math.min(
        base.toolbarHeight,
        clamp(settings.toolbar_height, MIN_COMPACT_TOOLBAR, MAX_COMPACT_TOOLBAR)
      ),
      tabHeight: Math.min(
        base.tabHeight,
        clamp(settings.tab_height, MIN_COMPACT_TAB, MAX_COMPACT_TAB)
      ),
      spacing: clamp(
        settings.spacing,
        MIN_COMPACT_SPACING,
        MAX_COMPACT_SPACING
      ),
    };
  }

  /** Stories to render; empty while news is off or no source is enabled. */
  function newsVisible(items, settings) {
    const config = settings || {};
    const sources = Array.isArray(config.sources) ? config.sources : [];
    if (!config.enabled || !sources.length) return [];
    const platforms = Array.isArray(config.platforms) ? config.platforms : [];
    return (Array.isArray(items) ? items : [])
      .filter(item => item && sources.includes(item.source))
      .filter(
        item =>
          !platforms.length ||
          (Array.isArray(item.platforms) &&
            item.platforms.some(platform => platforms.includes(platform)))
      )
      .slice(0, MAX_NEWS_ITEMS);
  }

  function formatNewsDate(timestamp, localeTag) {
    const seconds = Number(timestamp);
    if (!Number.isFinite(seconds) || seconds <= 0) return "";
    try {
      return new Intl.DateTimeFormat(localeTag || "en-US", {
        dateStyle: "medium",
      }).format(new Date(seconds * 1000));
    } catch {
      return "";
    }
  }

  function formatReleaseDate(value, localeTag) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
    if (!match) return String(value || "");
    const date = new Date(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3])
    );
    try {
      return new Intl.DateTimeFormat(localeTag || "en-US", {
        dateStyle: "long",
      }).format(date);
    } catch {
      return String(value);
    }
  }

  return {
    THEME_SCHEMA_VERSION,
    THEME_FONT_FAMILIES,
    WIDGET_IDS,
    ESSENTIAL_WIDGETS,
    LAYOUT_COLUMNS,
    SOURCE_IDS,
    PLATFORMS,
    containsActiveContent,
    validColor,
    sanitizeTheme,
    themeVars,
    wallpaperPolicy,
    wallpaperStyle,
    defaultLayout,
    isDefaultLayout,
    normalizeLayout,
    moveWidget,
    resizeWidget,
    setWidgetVisible,
    resetLayout,
    visibleWidgets,
    statsAnchored,
    statsBesideNotes,
    layoutValid,
    compactMetrics,
    newsVisible,
    formatNewsDate,
    formatReleaseDate,
  };
});
