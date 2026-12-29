// Node tests for the Nova Home validation core:
// node --test nova-home-core.test.mjs
/* eslint-disable sdl/no-insecure-url */
/* global Buffer */
import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_SHORTCUTS,
  base64Encode,
  escapeLike,
  normalizeAccent,
  normalizeHttpUrl,
  sanitizeNotes,
  sanitizeLayout,
  sanitizeQuery,
  sanitizeShortcut,
  sanitizeShortcutList,
  sanitizeSuggestion,
  sanitizeWallpaperPath,
  sanitizeWallpaperView,
  wallpaperMime,
} from "../content/nova-home-core.mjs";

test("LIKE escaping keeps user text literal", () => {
  assert.equal(escapeLike("100%_done\\"), "100\\%\\_done\\\\");
  assert.equal(escapeLike("plain"), "plain");
  assert.equal(escapeLike(null), "");
});

test("queries are trimmed, bounded and control-free", () => {
  assert.equal(sanitizeQuery("  rust  "), "rust");
  assert.equal(sanitizeQuery("a"), "");
  assert.equal(sanitizeQuery("a\nb"), "");
  assert.equal(sanitizeQuery("x".repeat(101)), "");
  assert.equal(sanitizeQuery(undefined), "");
});

test("only absolute http(s) URLs with a host pass", () => {
  assert.equal(
    normalizeHttpUrl("https://example.com/a b"),
    "https://example.com/a%20b"
  );
  assert.equal(
    normalizeHttpUrl("http://localhost:8080/"),
    "http://localhost:8080/"
  );
  for (const value of [
    "javascript:alert(1)",
    "data:text/html,x",
    "file:///C:/x",
    "example.com",
    "https://",
    "https://example.com/" + "a".repeat(2100),
  ]) {
    assert.equal(normalizeHttpUrl(value), "", value);
  }
});

test("shortcuts drop invalid entries, duplicates and overflow", () => {
  const result = sanitizeShortcutList([
    { title: "Nova", url: "https://nova.example/" },
    { title: "Nova again", url: "https://nova.example/" },
    { title: "Bad", url: "javascript:alert(1)" },
    { title: "  ", url: "http://second.example/" },
    ...Array.from({ length: 30 }, (_, index) => ({
      title: `Item ${index}`,
      url: `https://example.com/${index}`,
    })),
  ]);
  assert.equal(result.ok, true);
  assert.equal(result.list.length, MAX_SHORTCUTS);
  assert.equal(result.list[0].title, "Nova");
  assert.equal(result.list[1].title, "http://second.example/");
  assert.equal(
    result.list.filter(item => item.url === "https://nova.example/").length,
    1
  );
  assert.equal(sanitizeShortcutList("nope").ok, false);
  assert.equal(sanitizeShortcut({ url: "ftp://example.com" }), null);
});

test("notes are bounded, unique and safe to persist", () => {
  const result = sanitizeNotes([
    {
      id: "note-1",
      title: "  Plan\n today  ",
      body: "First\u0000 line\nSecond line",
      pinned: true,
    },
    { id: "note-1", title: "Duplicate", body: "" },
    { id: "bad id", title: "Invalid id", body: "" },
    { id: "note-2", title: "Long", body: "x".repeat(5000), pinned: "yes" },
  ]);
  assert.equal(result.ok, true);
  assert.deepEqual(result.notes, [
    {
      id: "note-1",
      title: "Plan  today",
      body: "First line\nSecond line",
      pinned: true,
    },
    {
      id: "note-2",
      title: "Long",
      body: "x".repeat(4096),
      pinned: false,
    },
  ]);
  assert.equal(sanitizeNotes("not a list").ok, false);
  assert.equal(
    sanitizeNotes(
      Array.from({ length: 40 }, (_, index) => ({
        id: `note-${index}`,
        title: `Note ${index}`,
        body: "",
      }))
    ).notes.length,
    32
  );
});

test("accent colors are normalized to six-digit hex", () => {
  assert.equal(normalizeAccent("#A1F"), "#aa11ff");
  assert.equal(normalizeAccent("#a35cff"), "#a35cff");
  for (const value of ["red", "url(x)", "#12345", "#gggggg", ""]) {
    assert.equal(normalizeAccent(value), "", value);
  }
});

test("suggestions are sanitized to http(s) with a bounded title", () => {
  const item = sanitizeSuggestion({
    title: "T\n".repeat(200),
    url: "https://example.com/x",
  });
  assert.equal(item.url, "https://example.com/x");
  assert.ok(item.title.length <= 120);
  assert.ok(!item.title.includes("\n"));
  assert.equal(
    sanitizeSuggestion({ title: "x", url: "javascript:alert(1)" }),
    null
  );
  assert.equal(sanitizeSuggestion({ title: "no url" }), null);
});

test("wallpaper view values are bounded", () => {
  assert.deepEqual(sanitizeWallpaperView({ brightness: 70.4, blur: 3.6 }), {
    brightness: 70,
    blur: 4,
  });
  assert.equal(sanitizeWallpaperView({ brightness: 10, blur: 0 }), null);
  assert.equal(sanitizeWallpaperView({ brightness: 70, blur: 90 }), null);
  assert.equal(sanitizeWallpaperView({ brightness: "x", blur: 0 }), null);
});

test("wallpaper paths need an absolute path and a supported image type", () => {
  assert.equal(wallpaperMime("C:\\pics\\a.PNG"), "image/png");
  assert.equal(wallpaperMime("a.webp"), "image/webp");
  assert.equal(wallpaperMime("a.exe"), "");
  assert.equal(sanitizeWallpaperPath("C:\\pics\\a.jpg"), "C:\\pics\\a.jpg");
  assert.equal(
    sanitizeWallpaperPath("\\\\server\\share\\a.png"),
    "\\\\server\\share\\a.png"
  );
  assert.equal(sanitizeWallpaperPath("relative\\a.png"), "");
  assert.equal(sanitizeWallpaperPath("C:\\pics\\a.svg"), "");
  assert.equal(sanitizeWallpaperPath("C:\\pics\\a.png\u0000"), "");
});

test("base64 matches Buffer across chunk boundaries", () => {
  assert.equal(base64Encode([]), "");
  assert.equal(base64Encode([77]), "TQ==");
  assert.equal(base64Encode([77, 97]), "TWE=");
  assert.equal(base64Encode([77, 97, 110]), "TWFu");
  for (const size of [1, 2, 3, 4, 5, 8191, 8192, 24576, 24577, 40000]) {
    const bytes = Uint8Array.from({ length: size }, (_, index) => index % 256);
    assert.equal(
      base64Encode(bytes),
      Buffer.from(bytes).toString("base64"),
      String(size)
    );
  }
});

test("layouts must be bounded and unique", () => {
  const layout = {
    widgets: [
      { id: "search", visible: true, order: 0, column: 0, span: 3, height: 0 },
      {
        id: "recent",
        visible: false,
        order: 1,
        column: 2,
        span: 1,
        height: 240,
      },
    ],
  };
  assert.deepEqual(sanitizeLayout(layout), layout);
  const invalid = [
    { widgets: [{ id: "search", order: 0, column: 0, span: 3, height: 0 }] },
    {
      widgets: [{ id: "search", order: 0, column: 2, span: 2, height: 0 }],
    },
    {
      widgets: [
        { id: "a", order: 0, column: 0, span: 1, height: 0 },
        { id: "a", order: 1, column: 0, span: 1, height: 0 },
      ],
    },
    { widgets: [{ id: "bad id", order: 0, column: 0, span: 1, height: 0 }] },
    { widgets: "nope" },
    null,
  ];
  for (const value of invalid) {
    assert.equal(sanitizeLayout(value), null, JSON.stringify(value));
  }
});
