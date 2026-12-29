// Node tests for the shared Nova theme core:
// node --test nova-theme-core.test.mjs
/* eslint-disable sdl/no-insecure-url */
import test from "node:test";
import assert from "node:assert/strict";
import {
  CSS_VARIABLE_NAMES,
  DEFAULT_ACCENT,
  MAX_COMMUNITY_CHARS,
  MAX_OVERRIDE_CHARS,
  containsActiveContent,
  exportCommunityTheme,
  normalizeAccent,
  normalizeHexColor,
  normalizeMode,
  normalizeMotion,
  parseCommunityTheme,
  parseThemeOverrides,
  resolveColorMode,
  resolveMotion,
  resolveTheme,
} from "../content/nova-theme-core.mjs";

const community = (patch = {}) => ({
  schema_version: 1,
  id: "midnight-cyan",
  name: "Midnight Cyan",
  author: "Nova",
  colors: { accent: "#58e7ff", background: "#04121a" },
  ...patch,
});

test("hex colors are canonicalized or rejected", () => {
  assert.equal(normalizeHexColor("#abc"), "#aabbcc");
  assert.equal(normalizeHexColor("#A1B2C3"), "#a1b2c3");
  assert.equal(normalizeHexColor(" #123456 "), "#123456");
  for (const value of [
    "red",
    "#12",
    "#12345",
    "#gggggg",
    "rgb(1, 2, 3)",
    "url(https://evil.example/a.png)",
    "#123456; background: red",
    "var(--accent)",
    123456,
    null,
  ]) {
    assert.equal(normalizeHexColor(value), "", String(value));
  }
  assert.equal(normalizeAccent("not-a-color"), DEFAULT_ACCENT);
  assert.equal(normalizeAccent("#ABC"), "#aabbcc");
});

test("mode and motion prefs fall back to their in-code defaults", () => {
  for (const value of ["system", "light", "dark", "DARK", " dark "]) {
    assert.ok(["system", "light", "dark"].includes(normalizeMode(value)));
  }
  assert.equal(normalizeMode("dark"), "dark");
  assert.equal(normalizeMode(""), "system");
  assert.equal(normalizeMode("sepia"), "system");
  assert.equal(normalizeMode(null), "system");

  assert.equal(normalizeMotion("reduced"), "reduced");
  assert.equal(normalizeMotion("FULL"), "full");
  assert.equal(normalizeMotion(""), "");
  assert.equal(normalizeMotion("sometimes"), "");
});

test("system mode follows the OS scheme and explicit modes win", () => {
  assert.equal(resolveColorMode("system", true), "dark");
  assert.equal(resolveColorMode("system", false), "light");
  assert.equal(resolveColorMode("", true), "dark");
  assert.equal(resolveColorMode("light", true), "light");
  assert.equal(resolveColorMode("dark", false), "dark");
  assert.equal(resolveColorMode("sepia", false), "light");
});

test("reduced motion wins when the pref or the OS asks for it", () => {
  assert.equal(resolveMotion("reduced", false), "reduced");
  assert.equal(resolveMotion("", true), "reduced");
  assert.equal(resolveMotion("full", true), "reduced");
  assert.equal(resolveMotion("full", false), "full");
  assert.equal(resolveMotion("", false), "full");
  assert.equal(resolveMotion("sometimes", false), "full");
});

test("active content markers are recognized", () => {
  for (const value of [
    "<script>",
    "javascript:alert(1)",
    "url(https://evil.example)",
    "@import 'x.css'",
    "var(--x)",
    "data:text/html,x",
  ]) {
    assert.equal(containsActiveContent(value), true, value);
  }
  for (const value of ["Midnight Cyan", "Nova theme", "a-b_c.d"]) {
    assert.equal(containsActiveContent(value), false, value);
  }
});

test("color overrides accept only known keys with hex values", () => {
  assert.deepEqual(parseThemeOverrides(""), {
    ok: true,
    errors: [],
    colors: {},
  });
  assert.deepEqual(parseThemeOverrides(null), {
    ok: true,
    errors: [],
    colors: {},
  });
  const valid = parseThemeOverrides(
    '{"accent":"#ABC","background":"#04121a","toolbar":"#071b26","tab":"#0a2431"}'
  );
  assert.equal(valid.ok, true, valid.errors.join(" "));
  assert.deepEqual(valid.colors, {
    accent: "#aabbcc",
    background: "#04121a",
    toolbar: "#071b26",
    tab: "#0a2431",
  });
  // Objects are accepted as well as JSON text.
  assert.deepEqual(parseThemeOverrides({ accent: "#123456" }).colors, {
    accent: "#123456",
  });
  // Empty objects are valid but change nothing.
  assert.deepEqual(parseThemeOverrides({}), {
    ok: true,
    errors: [],
    colors: {},
  });

  for (const [value, reason] of [
    ['{"script":"#123456"}', "Unknown theme override"],
    ['{"accent":"red"}', "must be a hex color"],
    ['{"accent":"url(https://evil.example)"}', "must be a hex color"],
    ['{"accent":"#123456; background: red"}', "must be a hex color"],
    ['{"accent":123456}', "must be a hex color"],
    ["[]", "JSON object"],
    ["null", "JSON object"],
    ["not json", "not valid JSON"],
    [
      `{"accent":"#123456","x":"${"a".repeat(MAX_OVERRIDE_CHARS)}"}`,
      "too large",
    ],
  ]) {
    const result = parseThemeOverrides(value);
    assert.equal(result.ok, false, value);
    assert.deepEqual(result.colors, {});
    assert.ok(
      result.errors.some(error => error.includes(reason)),
      `${value}: ${result.errors.join(" ")}`
    );
  }
});

test("a valid community theme keeps only known, normalized fields", () => {
  const result = parseCommunityTheme(community());
  assert.equal(result.ok, true, result.errors.join(" "));
  assert.equal(result.theme.id, "midnight-cyan");
  assert.equal(result.theme.name, "Midnight Cyan");
  assert.deepEqual(result.theme.colors, {
    accent: "#58e7ff",
    background: "#04121a",
  });
  assert.deepEqual(result.theme.font, { family: "system", scale_percent: 100 });

  const full = parseCommunityTheme({
    ...community(),
    colors: {
      accent: "#58E7FF",
      background: "#04121a",
      toolbar: "#071b26",
      tab: "#0a2431",
    },
    font: { family: "serif", scale_percent: 105 },
  });
  assert.equal(full.ok, true, full.errors.join(" "));
  assert.equal(full.theme.colors.accent, "#58e7ff");
  assert.deepEqual(full.theme.font, { family: "serif", scale_percent: 105 });
  // A UTF-8 BOM from a Windows editor is stripped by trimming.
  const bom = parseCommunityTheme(`\uFEFF${JSON.stringify(community())}`);
  assert.equal(bom.ok, true, bom.errors.join(" "));
});

test("community themes reject scripts, URLs, unknown keys and bad shapes", () => {
  const cases = [
    ["", "empty"],
    ["   ", "empty"],
    ["not json", "not valid JSON"],
    ["[]", "JSON object"],
    ["null", "JSON object"],
    [
      JSON.stringify({ ...community(), script: "alert(1)" }),
      "Unknown theme field",
    ],
    [JSON.stringify({ ...community(), css: "body{}" }), "Unknown theme field"],
    [
      JSON.stringify({ ...community(), url: "https://evil.example" }),
      "Unknown theme field",
    ],
    [
      JSON.stringify({ ...community(), plugin: "x.dll" }),
      "Unknown theme field",
    ],
    [
      '{"schema_version":1,"id":"x","name":"X","colors":{"accent":"#123456"},"__proto__":{"x":1}}',
      "Unknown theme field",
    ],
    [JSON.stringify(community({ schema_version: 2 })), "schema version"],
    [JSON.stringify(community({ id: "Bad Id" })), "Theme id"],
    [JSON.stringify(community({ id: "x".repeat(65) })), "Theme id"],
    [JSON.stringify(community({ id: "" })), "Theme id"],
    [JSON.stringify(community({ name: "" })), "Theme name is required"],
    [
      JSON.stringify(community({ name: "<script>alert(1)</script>" })),
      "Theme name",
    ],
    [JSON.stringify(community({ name: "javascript:alert(1)" })), "Theme name"],
    [JSON.stringify(community({ name: "x".repeat(61) })), "Theme name"],
    [
      JSON.stringify(community({ author: "url(https://evil.example)" })),
      "Theme author",
    ],
    [
      JSON.stringify(
        community({ colors: { accent: "url(https://evil.example)" } })
      ),
      "Theme color 'accent'",
    ],
    [
      JSON.stringify(community({ colors: { background_image: "#123456" } })),
      "Unknown theme color",
    ],
    [JSON.stringify(community({ colors: [] })), "Theme colors must be"],
    [JSON.stringify(community({ colors: {} })), "at least one color"],
    [
      JSON.stringify(
        community({ font: { family: "https://evil.example/f.woff2" } })
      ),
      "font family",
    ],
    [JSON.stringify(community({ font: { family: "comic" } })), "font family"],
    [JSON.stringify(community({ font: { scale_percent: 79 } })), "text scale"],
    [JSON.stringify(community({ font: { scale_percent: 131 } })), "text scale"],
    [
      JSON.stringify(community({ font: { scale_percent: "100" } })),
      "text scale",
    ],
    [
      JSON.stringify(community({ font: { scale_percent: 100.5 } })),
      "text scale",
    ],
    [
      JSON.stringify(community({ font: { weight: 700 } })),
      "Unknown theme font field",
    ],
    [JSON.stringify(community({ font: "serif" })), "Theme font must be"],
    [
      `{"id":"x","name":"X","colors":{"accent":"#123456"},"pad":"${"a".repeat(MAX_COMMUNITY_CHARS)}"}`,
      "too large",
    ],
  ];
  for (const [value, reason] of cases) {
    const result = parseCommunityTheme(value);
    assert.equal(result.ok, false, `${reason}: ${value}`);
    assert.equal(result.theme, null);
    assert.ok(
      result.errors.some(error => error.includes(reason)),
      `${reason}: ${result.errors.join(" ")}`
    );
  }
});

test("export only writes the normalized document", () => {
  const json = exportCommunityTheme(community());
  const parsed = JSON.parse(json);
  assert.deepEqual(parsed, parseCommunityTheme(community()).theme);
  assert.ok(!json.includes("script"));
  assert.equal(exportCommunityTheme({ id: "bad id" }), "");
  assert.equal(exportCommunityTheme("not a theme"), "");
});

test("resolved themes provide the full safe variable set", () => {
  const resolved = resolveTheme({});
  assert.equal(resolved.mode, "dark");
  assert.equal(resolved.motion, "full");
  assert.equal(resolved.accent, DEFAULT_ACCENT);
  assert.equal(resolved.cssVars["--nova-bg"], "#090D1B");
  assert.equal(resolved.cssVars["--nova-text"], "#F4F4FA");
  assert.deepEqual(
    Object.keys(resolved.cssVars).sort(),
    [...CSS_VARIABLE_NAMES].sort()
  );
  for (const variable of CSS_VARIABLE_NAMES) {
    const value = resolved.cssVars[variable];
    assert.equal(typeof value, "string", variable);
    assert.ok(!!value.length, variable);
    assert.ok(
      !/https?:|url\(|javascript:|script|<|>/i.test(value),
      `${variable}: ${value}`
    );
  }
  assert.equal(
    resolved.cssVars["--nova-gradient"].match(/radial-gradient\(/g).length,
    3
  );
});

test("light, dark and system modes select the design token palettes", () => {
  const dark = resolveTheme({ mode: "dark" });
  assert.equal(dark.mode, "dark");
  assert.equal(dark.cssVars["--nova-bg"], "#090D1B");
  assert.equal(dark.cssVars["--nova-toolbar"], "#17152B");

  const light = resolveTheme({ mode: "light" });
  assert.equal(light.mode, "light");
  assert.equal(light.cssVars["--nova-bg"], "#F4F4FA");
  assert.equal(light.cssVars["--nova-toolbar"], "#FFFFFF");
  assert.equal(light.cssVars["--nova-text"], "#17152B");

  assert.equal(resolveTheme({ mode: "system", systemDark: true }).mode, "dark");
  assert.equal(
    resolveTheme({ mode: "system", systemDark: false }).mode,
    "light"
  );
  assert.equal(resolveTheme({ mode: "", systemDark: false }).mode, "light");
  assert.equal(resolveTheme({ mode: "sepia", systemDark: true }).mode, "dark");
});

test("accent and override layers are applied only when valid", () => {
  const accent = resolveTheme({ accent: "#ABC" });
  assert.equal(accent.accent, "#aabbcc");
  assert.equal(accent.cssVars["--nova-accent"], "#aabbcc");
  assert.equal(resolveTheme({ accent: "red" }).accent, DEFAULT_ACCENT);

  const everyday = resolveTheme({
    everyday: '{"accent":"#112233","background":"#ffffff"}',
  });
  assert.equal(everyday.variant, "everyday");
  assert.equal(everyday.cssVars["--nova-accent"], "#112233");
  assert.equal(everyday.cssVars["--nova-bg"], "#ffffff");
  // Derived text on a light override stays readable.
  assert.equal(everyday.cssVars["--nova-text"], "#000000");

  const gamingOff = resolveTheme({ gaming: '{"accent":"#ff0000"}' });
  assert.equal(gamingOff.cssVars["--nova-accent"], DEFAULT_ACCENT);
  const gamingOn = resolveTheme({
    gaming: '{"accent":"#ff0000"}',
    gamingActive: true,
  });
  assert.equal(gamingOn.variant, "gaming");
  assert.equal(gamingOn.cssVars["--nova-accent"], "#ff0000");
  // Gaming layers on top of Everyday.
  const stacked = resolveTheme({
    everyday: '{"background":"#101010"}',
    gaming: '{"accent":"#ff0000"}',
    gamingActive: true,
  });
  assert.equal(stacked.cssVars["--nova-bg"], "#101010");
  assert.equal(stacked.cssVars["--nova-accent"], "#ff0000");

  const invalid = resolveTheme({
    everyday: '{"script":"#ffffff"}',
    gaming: "not json",
    gamingActive: true,
    community: '{"url":"https://evil.example"}',
  });
  assert.equal(invalid.variant, "");
  assert.equal(invalid.cssVars["--nova-bg"], "#090D1B");
  assert.ok(invalid.notices.length >= 3);
  assert.ok(invalid.notices.every(notice => !/https?:|url\(/.test(notice)));
});

test("community colors layer under an explicit accent preference", () => {
  const theme = JSON.stringify({
    ...community(),
    colors: {
      accent: "#58e7ff",
      background: "#04121a",
      tab: "#0a2431",
      toolbar: "#071b26",
    },
  });
  const resolved = resolveTheme({ community: theme });
  assert.equal(resolved.community.id, "midnight-cyan");
  assert.equal(resolved.cssVars["--nova-accent"], "#58e7ff");
  assert.equal(resolved.cssVars["--nova-bg"], "#04121a");
  assert.equal(resolved.cssVars["--nova-panel"], "#0a2431");

  const withAccent = resolveTheme({ community: theme, accent: "#123456" });
  assert.equal(withAccent.cssVars["--nova-accent"], "#123456");
});

test("private windows keep the red edition regardless of the theme", () => {
  const resolved = resolveTheme({
    mode: "light",
    accent: "#00ff00",
    everyday: '{"background":"#ffffff"}',
    gaming: '{"accent":"#ff0000"}',
    gamingActive: true,
    community: JSON.stringify(community()),
    private: true,
  });
  assert.equal(resolved.mode, "dark");
  assert.equal(resolved.variant, "");
  assert.equal(resolved.community, null);
  assert.equal(resolved.accent, "#f04b60");
  assert.equal(resolved.cssVars["--nova-bg"], "#0c0608");
  assert.equal(resolved.cssVars["--nova-text"], "#fff1f2");
});

test("motion is reflected in the emitted duration", () => {
  assert.equal(resolveTheme({}).cssVars["--nova-motion-duration"], "160ms");
  assert.equal(
    resolveTheme({ motion: "reduced" }).cssVars["--nova-motion-duration"],
    "0ms"
  );
  assert.equal(
    resolveTheme({ osReducedMotion: true }).cssVars["--nova-motion-duration"],
    "0ms"
  );
  assert.equal(
    resolveTheme({ motion: "full", osReducedMotion: true }).cssVars[
      "--nova-motion-duration"
    ],
    "0ms"
  );
  assert.equal(resolveTheme({ motion: "full" }).motion, "full");
});

test("garbage input never throws and never reaches the variables", () => {
  for (const input of [
    null,
    undefined,
    "x",
    [],
    { community: 42 },
    { accent: {} },
  ]) {
    const resolved = resolveTheme(input);
    assert.ok(["light", "dark"].includes(resolved.mode));
    assert.ok(["full", "reduced"].includes(resolved.motion));
    assert.ok(resolved.cssVars["--nova-accent"].startsWith("#"));
  }
});
