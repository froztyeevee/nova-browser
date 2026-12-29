// Node tests for the chrome theme controller: node --test nova-theme-chrome.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import * as core from "../content/nova-theme-core.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = fs.readFileSync(
  path.join(__dirname, "..", "content", "nova-theme.js"),
  "utf8"
);

function runChrome({
  prefs = {},
  isPrivate = false,
  systemDark = true,
  osReduced = false,
} = {}) {
  const values = new Map(Object.entries(prefs));
  const properties = new Map();
  const observers = new Map();
  const root = {
    dataset: {},
    style: {
      setProperty: (key, value) => properties.set(key, String(value)),
      removeProperty: key => properties.delete(key),
      getPropertyValue: key => properties.get(key) || "",
    },
  };
  const noop = () => {};
  const media = query => ({
    matches: query.includes("color-scheme") ? systemDark : osReduced,
    addEventListener: noop,
  });
  const sandbox = {
    console,
    document: { documentElement: root, addEventListener: noop },
    window: { matchMedia: media, addEventListener: noop },
    ChromeUtils: {
      importESModule(url) {
        if (url.includes("nova-theme-core")) {
          return core;
        }
        return {
          PrivateBrowsingUtils: { isWindowPrivate: () => isPrivate },
        };
      },
    },
    Services: {
      prefs: {
        getStringPref: (key, fallback) => values.get(key) ?? fallback,
        addObserver: (key, callback) => observers.set(key, callback),
        removeObserver: key => observers.delete(key),
      },
    },
  };
  vm.runInNewContext(SCRIPT, sandbox, { filename: "nova-theme.js" });
  return {
    root,
    properties,
    setPref(key, value) {
      values.set(key, value);
      for (const callback of observers.values()) {
        callback();
      }
    },
  };
}

test("defaults resolve to the system scheme and the Nova accent", () => {
  const dark = runChrome({ systemDark: true });
  assert.equal(dark.root.dataset.novaTheme, "dark");
  assert.equal(dark.root.dataset.novaMotion, "full");
  assert.equal(dark.root.dataset.novaPrivate, undefined);
  assert.equal(dark.properties.get("--nova-bg"), "#090D1B");
  assert.equal(dark.properties.get("--nova-accent"), "#7955F5");
  assert.equal(dark.properties.get("--nova-motion-duration"), "160ms");

  const light = runChrome({ systemDark: false });
  assert.equal(light.root.dataset.novaTheme, "light");
  assert.equal(light.properties.get("--nova-bg"), "#F4F4FA");
});

test("mode, accent and motion prefs are applied", () => {
  const run = runChrome({
    prefs: {
      "nova.theme.mode": "light",
      "nova.theme.accent": "#ABC",
      "nova.theme.motion": "reduced",
    },
    systemDark: true,
  });
  assert.equal(run.root.dataset.novaTheme, "light");
  assert.equal(run.root.dataset.novaMotion, "reduced");
  assert.equal(run.properties.get("--nova-accent"), "#aabbcc");
  assert.equal(run.properties.get("--nova-motion-duration"), "0ms");
});

test("OS reduced motion wins over an explicit full preference", () => {
  const run = runChrome({
    prefs: { "nova.theme.motion": "full" },
    osReduced: true,
  });
  assert.equal(run.root.dataset.novaMotion, "reduced");
  assert.equal(run.properties.get("--nova-motion-duration"), "0ms");
});

test("private windows keep the red edition regardless of the theme", () => {
  const run = runChrome({
    prefs: {
      "nova.theme.mode": "light",
      "nova.theme.accent": "#00ff00",
      "nova.theme.community":
        '{"schema_version":1,"id":"x","name":"X","colors":{"background":"#ffffff"}}',
    },
    isPrivate: true,
    systemDark: false,
  });
  assert.equal(run.root.dataset.novaTheme, "dark");
  assert.equal(run.root.dataset.novaPrivate, "true");
  assert.equal(run.properties.get("--nova-bg"), "#0c0608");
  assert.equal(run.properties.get("--nova-accent"), "#f04b60");
  assert.equal(run.properties.get("--nova-text"), "#fff1f2");
});

test("community theme and legacy accent prefs are read", () => {
  const community = runChrome({
    prefs: {
      "nova.theme.community":
        '{"schema_version":1,"id":"cyan","name":"Cyan","colors":{"accent":"#58e7ff","background":"#04121a"}}',
    },
  });
  assert.equal(community.properties.get("--nova-bg"), "#04121a");
  assert.equal(community.properties.get("--nova-accent"), "#58e7ff");

  const legacy = runChrome({ prefs: { "nova.home.accent": "#123456" } });
  assert.equal(legacy.properties.get("--nova-accent"), "#123456");
});

test("invalid theme documents are ignored", () => {
  const run = runChrome({
    prefs: {
      "nova.theme.community": '{"script":"alert(1)"}',
      "nova.theme.everyday": '{"background":"url(https://evil.example)"}',
      "nova.theme.accent": "not-a-color",
    },
  });
  assert.equal(run.properties.get("--nova-bg"), "#090D1B");
  assert.equal(run.properties.get("--nova-accent"), "#7955F5");
});

test("changing a pref re-applies the theme", () => {
  const run = runChrome({ systemDark: true });
  assert.equal(run.root.dataset.novaTheme, "dark");
  run.setPref("nova.theme.mode", "light");
  assert.equal(run.root.dataset.novaTheme, "light");
  assert.equal(run.properties.get("--nova-bg"), "#F4F4FA");
});
