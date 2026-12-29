// Node tests for the New Tab customization helpers: node --test customize.test.js
/* global require */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const customize = require("../content/customize-core.js");

const validTheme = () => ({
  schema_version: 1,
  id: "midnight-cyan",
  name: "Midnight Cyan",
  author: "Nova",
  colors: {
    accent: "#58e7ff",
    background: "#04121a",
    toolbar: "#071b26",
    tab: "#0a2431",
  },
  font: { family: "sans", scale_percent: 100 },
});

test("a valid theme keeps only known fields and yields safe CSS variables", () => {
  const result = customize.sanitizeTheme(validTheme());
  assert.equal(result.ok, true, result.errors.join(" "));
  assert.equal(result.theme.id, "midnight-cyan");
  const vars = customize.themeVars(validTheme());
  assert.equal(vars["--accent"], "#58e7ff");
  assert.equal(vars["--bg"], "#04121a");
  assert.match(vars["--theme-font"], /Segoe UI/);
  assert.equal(vars["--theme-font-scale"], "100%");
});

test("themes with JavaScript, HTML, CSS or URL content are rejected", () => {
  const cases = [
    { name: "<script>alert(1)</script>" },
    { author: "javascript:alert(1)" },
    { colors: { accent: "url(https://evil.example/a.png)" } },
    { colors: { background: "red; background:url(https://evil.example)" } },
    { font: { family: "https://evil.example/font.woff2" } },
  ];
  for (const patch of cases) {
    const theme = { ...validTheme(), ...patch };
    if (patch.colors) {
      theme.colors = { ...validTheme().colors, ...patch.colors };
    }
    if (patch.font) {
      theme.font = { ...validTheme().font, ...patch.font };
    }
    const result = customize.sanitizeTheme(theme);
    assert.equal(result.ok, false, JSON.stringify(patch));
    assert.equal(result.theme, null);
    assert.deepEqual(customize.themeVars(theme), {});
  }
});

test("unknown theme fields are rejected instead of ignored", () => {
  for (const extra of [
    { script: "alert(1)" },
    { css: "body{}" },
    { html: "<b>x</b>" },
    { url: "https://evil.example" },
    { plugin: "x.dll" },
  ]) {
    const result = customize.sanitizeTheme({ ...validTheme(), ...extra });
    assert.equal(result.ok, false, JSON.stringify(extra));
    assert.ok(
      result.errors.some(error => error.includes("Unknown theme field"))
    );
  }
  // Unknown nested fields are rejected too.
  const nested = validTheme();
  nested.colors = {
    ...nested.colors,
    background_image: "url(https://evil.example)",
  };
  assert.equal(customize.sanitizeTheme(nested).ok, false);
});

test("theme schema, colors and scale are validated", () => {
  for (const bad of [
    { schema_version: 2 },
    { id: "Not Valid!" },
    { name: "" },
    { colors: { accent: "rgb(1,2,3)" } },
    { colors: { accent: "#12345" } },
    { font: { scale_percent: 10 } },
  ]) {
    const theme = { ...validTheme(), ...bad };
    if (bad.colors) {
      theme.colors = { ...validTheme().colors, ...bad.colors };
    }
    if (bad.font) {
      theme.font = { ...validTheme().font, ...bad.font };
    }
    assert.equal(customize.sanitizeTheme(theme).ok, false, JSON.stringify(bad));
  }
  assert.equal(customize.sanitizeTheme(null).ok, false);
  assert.equal(customize.sanitizeTheme([]).ok, false);
  assert.equal(customize.validColor("#a35cff"), true);
  assert.equal(customize.validColor("javascript:alert(1)"), false);
});

const wallpaper = () => ({
  enabled: true,
  kind: "video",
  source: "C:\\Wallpapers\\nova.mp4",
  autoplay: true,
  pause_when_hidden: true,
  pause_in_gaming: true,
  reduced_motion: "pause",
  brightness: 70,
  blur: 8,
});

test("wallpaper plays only when nothing pauses it", () => {
  const context = {
    home_visible: true,
    gaming_mode: false,
    battery_saver: false,
    reduced_motion: false,
    user_paused: false,
  };
  assert.equal(customize.wallpaperPolicy(wallpaper(), context).play, true);

  assert.deepEqual(
    customize.wallpaperPolicy(wallpaper(), { ...context, home_visible: false }),
    { play: false, reasons: ["hidden"] }
  );
  assert.deepEqual(
    customize.wallpaperPolicy(wallpaper(), { ...context, gaming_mode: true }),
    { play: false, reasons: ["gaming"] }
  );
  assert.deepEqual(
    customize.wallpaperPolicy(wallpaper(), { ...context, battery_saver: true }),
    { play: false, reasons: ["battery_saver"] }
  );
  assert.deepEqual(
    customize.wallpaperPolicy(wallpaper(), {
      ...context,
      reduced_motion: true,
    }),
    { play: false, reasons: ["reduced_motion"] }
  );
  assert.deepEqual(
    customize.wallpaperPolicy(wallpaper(), { ...context, user_paused: true }),
    { play: false, reasons: ["user_paused"] }
  );
  assert.deepEqual(
    customize.wallpaperPolicy(wallpaper(), {
      home_visible: false,
      gaming_mode: true,
      battery_saver: true,
      reduced_motion: true,
      user_paused: true,
    }),
    {
      play: false,
      reasons: [
        "user_paused",
        "hidden",
        "gaming",
        "battery_saver",
        "reduced_motion",
      ],
    }
  );
});

test("wallpaper policy respects explicit opt-outs and never plays from a URL", () => {
  const context = {
    home_visible: false,
    gaming_mode: true,
    battery_saver: false,
    reduced_motion: true,
    user_paused: false,
  };
  const lenient = {
    ...wallpaper(),
    pause_when_hidden: false,
    pause_in_gaming: false,
    reduced_motion: "keep_playing",
  };
  assert.equal(customize.wallpaperPolicy(lenient, context).play, true);
  assert.equal(
    customize.wallpaperPolicy(lenient, { ...context, user_paused: true }).play,
    false
  );
  // Battery saver has no per-wallpaper opt-out; turning the saver off is it.
  assert.equal(
    customize.wallpaperPolicy(lenient, { ...context, battery_saver: true })
      .play,
    false
  );

  const remote = { ...wallpaper(), source: "https://evil.example/wall.mp4" };
  assert.deepEqual(
    customize.wallpaperPolicy(remote, {
      ...context,
      home_visible: true,
      gaming_mode: false,
      reduced_motion: false,
    }),
    { play: false, reasons: ["disabled"] }
  );
  const localData = { ...wallpaper(), source: "data:video/mp4;base64,AAAA" };
  assert.equal(
    customize.wallpaperPolicy(localData, {
      ...context,
      home_visible: true,
      gaming_mode: false,
      reduced_motion: false,
    }).play,
    true
  );
  assert.equal(
    customize.wallpaperPolicy({ ...wallpaper(), enabled: false }, context).play,
    false
  );
  assert.deepEqual(
    customize.wallpaperPolicy(
      { ...wallpaper(), autoplay: false },
      {
        ...context,
        home_visible: true,
        gaming_mode: false,
        reduced_motion: false,
      }
    ).reasons,
    ["autoplay_off"]
  );
});

test("wallpaper style clamps brightness and blur to numbers", () => {
  const style = customize.wallpaperStyle({
    ...wallpaper(),
    brightness: 500,
    blur: 500,
  });
  assert.equal(style.filter, "brightness(100%) blur(40px)");
  assert.equal(style.opacity, "1");
  assert.equal(customize.wallpaperStyle({}).opacity, "0");
});

test("widget layout defaults, normalizes and persists a roundtrip", () => {
  const defaults = customize.defaultLayout();
  assert.equal(customize.layoutValid(defaults), true);
  assert.deepEqual(customize.visibleWidgets(defaults), [
    "clock",
    "search",
    "stats",
    "quick_links",
  ]);
  // The default Statistics slot is "after search", the same value as
  // HomeStats::position's default in the shell.
  const statsIndex = defaults.widgets.findIndex(
    widget => widget.id === "stats"
  );
  assert.equal(statsIndex, 2);
  assert.equal(defaults.widgets[statsIndex - 1].id, "search");
  assert.equal(defaults.widgets[statsIndex + 1].id, "quick_links");

  const stored = {
    widgets: [
      { id: "news", visible: true, order: 0, column: 0, span: 2, height: 180 },
      {
        id: "stats",
        visible: false,
        order: 1,
        column: 2,
        span: 3,
        height: 9999,
      },
      { id: "news", visible: false, order: 2, column: 0, span: 1, height: 0 },
      { id: "evil", visible: true, order: 3, column: 0, span: 1, height: 0 },
    ],
  };
  const normalized = customize.normalizeLayout(stored);
  assert.equal(normalized.widgets.length, customize.WIDGET_IDS.length);
  assert.equal(normalized.widgets[0].id, "news");
  assert.equal(
    normalized.widgets.filter(widget => widget.id === "news").length,
    1
  );
  const stats = normalized.widgets.find(widget => widget.id === "stats");
  assert.equal(stats.column, 2);
  assert.equal(stats.span, 1, "span is clamped to the remaining columns");
  assert.equal(stats.height, 800);

  // JSON is the persistence format; normalizing the parsed value is stable.
  assert.deepEqual(
    customize.normalizeLayout(JSON.parse(JSON.stringify(normalized))),
    normalized
  );
});

test("layout moves, resizes, hides and resets", () => {
  let layout = customize.defaultLayout();
  layout = customize.moveWidget(layout, "stats", 0);
  assert.equal(layout.widgets[0].id, "stats");
  // Out-of-range targets clamp to the first/last slot instead of dropping the
  // widget or leaving a hole.
  assert.equal(
    customize.moveWidget(layout, "stats", 999).widgets.at(-1).id,
    "stats"
  );
  assert.equal(
    customize.moveWidget(layout, "stats", -5).widgets[0].id,
    "stats"
  );
  layout = customize.resizeWidget(layout, "stats", 2, 320);
  assert.equal(layout.widgets[0].span, 2);
  assert.equal(layout.widgets[0].height, 320);
  layout = customize.resizeWidget(layout, "stats", 99, 9999);
  assert.equal(layout.widgets[0].span, 3);
  assert.equal(layout.widgets[0].height, 800);
  layout = customize.setWidgetVisible(layout, "stats", false);
  assert.equal(layout.widgets[0].visible, false);
  assert.deepEqual(customize.resetLayout(), customize.defaultLayout());

  // Unknown ids are ignored, never inserted.
  const unchanged = customize.moveWidget(layout, "evil", 0);
  assert.equal(
    unchanged.widgets.some(widget => widget.id === "evil"),
    false
  );
  // A layout that dropped the essential search box is invalid.
  assert.equal(
    customize.layoutValid({
      widgets: [{ id: "clock", column: 0, span: 1, height: 0 }],
    }),
    false
  );
});

test("compact metrics respect accessible minimums", () => {
  const normal = { toolbarHeight: 44, tabHeight: 36 };
  assert.deepEqual(customize.compactMetrics({ enabled: false }, normal), {
    toolbarHeight: 44,
    tabHeight: 36,
    spacing: 100,
  });
  assert.deepEqual(
    customize.compactMetrics(
      { enabled: true, toolbar_height: 30, tab_height: 26, spacing: 60 },
      normal
    ),
    { toolbarHeight: 30, tabHeight: 26, spacing: 60 }
  );
  const clamped = customize.compactMetrics(
    { enabled: true, toolbar_height: 2, tab_height: 2, spacing: 0 },
    normal
  );
  assert.equal(clamped.toolbarHeight, 28);
  assert.equal(clamped.tabHeight, 24);
  assert.equal(clamped.spacing, 25);
});

const story = (id, source, platforms) => ({
  id,
  title: `Story ${id}`,
  url: `https://example.com/${id}`,
  source,
  platforms,
  published_at: 1_700_000_000,
});

test("gaming news shows nothing until enabled with a source", () => {
  const items = [story("1", "steam", ["pc"])];
  assert.deepEqual(
    customize.newsVisible(items, {
      enabled: false,
      sources: ["steam"],
      platforms: [],
    }),
    []
  );
  assert.deepEqual(
    customize.newsVisible(items, { enabled: true, sources: [], platforms: [] }),
    []
  );
  assert.equal(
    customize.newsVisible(items, {
      enabled: true,
      sources: ["steam"],
      platforms: [],
    }).length,
    1
  );
});

test("gaming news filters by source and platform", () => {
  const items = [
    story("1", "steam", ["pc"]),
    story("2", "steam", ["xbox"]),
    story("3", "xbox", ["pc"]),
  ];
  const visible = customize.newsVisible(items, {
    enabled: true,
    sources: ["steam"],
    platforms: ["pc"],
  });
  assert.deepEqual(
    visible.map(item => item.id),
    ["1"]
  );
  const allPlatforms = customize.newsVisible(items, {
    enabled: true,
    sources: ["steam", "xbox"],
    platforms: [],
  });
  assert.deepEqual(
    allPlatforms.map(item => item.id),
    ["1", "2", "3"]
  );
  assert.deepEqual(
    customize.newsVisible([], { enabled: true, sources: ["steam"] }),
    []
  );
});

test("news and release dates format only real values", () => {
  assert.equal(customize.formatNewsDate(0, "en-US"), "");
  assert.equal(customize.formatNewsDate("nope", "en-US"), "");
  assert.notEqual(customize.formatNewsDate(1_700_000_000, "en-US"), "");
  assert.equal(
    customize.formatReleaseDate("2027-03-14", "en-US").includes("2027"),
    true
  );
  assert.equal(customize.formatReleaseDate("nope", "en-US"), "nope");
});

test("default layout detection distinguishes the built-in arrangement from a customization", () => {
  const fallback = customize.defaultLayout();
  assert.equal(customize.isDefaultLayout(fallback), true);
  assert.equal(customize.isDefaultLayout(null), true);
  const hidden = JSON.parse(JSON.stringify(fallback));
  hidden.widgets[0].visible = !hidden.widgets[0].visible;
  assert.equal(customize.isDefaultLayout(hidden), false);
  const moved = JSON.parse(JSON.stringify(fallback));
  moved.widgets[1].column = 2;
  moved.widgets[1].span = 1;
  assert.equal(customize.isDefaultLayout(moved), false);
});

test("statistics anchor to the bottom only directly below a full-width search", () => {
  const all = customize.defaultLayout();
  const shown = all.widgets.map((widget) => widget.id);
  assert.equal(customize.statsAnchored(all, shown), true);
  // Hidden or empty widgets do not separate the pair, visible ones do.
  const moved = customize.normalizeLayout(all);
  const order = ["clock", "search", "quick_links", "stats"];
  moved.widgets.sort((a, b) => (order.indexOf(a.id) + 1 || 99) - (order.indexOf(b.id) + 1 || 99));
  assert.equal(customize.statsAnchored(moved, ["clock", "search", "stats"]), true);
  assert.equal(customize.statsAnchored(moved, order), false);
  // Statistics above search, or not shown, keep their own position.
  const above = { ...all, widgets: [...all.widgets].reverse() };
  assert.equal(customize.statsAnchored(above, ["search", "stats"]), false);
  assert.equal(customize.statsAnchored(all, ["clock", "search"]), false);
  // Side-by-side widgets need the grid, so that arrangement is left alone.
  const narrow = {
    ...all,
    widgets: all.widgets.map((widget) => (widget.id === "clock" ? { ...widget, span: 1 } : widget)),
  };
  assert.equal(customize.statsAnchored(narrow, shown), false);
});

test("statistics share the bottom row with quick notes when there is room", () => {
  const layout = customize.defaultLayout();
  const shown = ["clock", "search", "stats", "notes"];
  // Ultrawide, 1080p and a 1366 px laptop all fit the two side by side.
  for (const width of [3440, 1920, 1366, 1100]) {
    assert.equal(customize.statsBesideNotes(layout, shown, width), true, String(width));
  }
  // Too narrow (or zoomed in that far): keep them stacked.
  assert.equal(customize.statsBesideNotes(layout, shown, 1099), false);
  assert.equal(customize.statsBesideNotes(layout, shown, NaN), false);
  // Only quick notes directly below statistics share its row.
  assert.equal(customize.statsBesideNotes(layout, ["search", "stats"], 1920), false);
  assert.equal(
    customize.statsBesideNotes(layout, ["search", "stats", "quick_links", "notes"], 1920),
    false
  );
  // Not anchored to the bottom, so the arrangement is left alone.
  assert.equal(customize.statsBesideNotes(layout, ["stats", "notes"], 1920), false);
  // A statistics card resized by hand could outgrow quick notes.
  const tall = customize.resizeWidget(layout, "stats", 3, 400);
  assert.equal(customize.statsBesideNotes(tall, shown, 1920), false);
});
