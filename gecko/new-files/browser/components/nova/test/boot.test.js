// Node tests for the New Tab boot markers: node --test boot.test.js
/* global require, __dirname */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "..", "content", "boot.js"),
  "utf8"
);

function run({ search = "", boot } = {}) {
  const classes = new Set();
  const styles = {};
  const documentElement = {
    dataset: {},
    classList: { add: name => classes.add(name) },
    style: {
      setProperty: (name, value) => {
        styles[name] = value;
      },
    },
  };
  vm.runInNewContext(source, {
    location: { search },
    document: { documentElement },
    URLSearchParams,
    window: boot === undefined ? {} : { NovaHomeBoot: boot },
  });
  return { dataset: documentElement.dataset, classes: [...classes], styles };
}

test("the private marker sets the root theme attribute", () => {
  assert.equal(run({ search: "?private=1" }).dataset.private, "true");
  assert.equal(run({ search: "?x=1&private=1" }).dataset.private, "true");
  assert.equal(run({ search: "" }).dataset.private, undefined);
});

test("boot config applies private, fade and interface scale before the stylesheet", () => {
  const result = run({
    boot: {
      private: true,
      ui_scale: 1.5,
      animation: { fade: true, duration: 120 },
    },
  });
  assert.equal(result.dataset.private, "true");
  assert.deepEqual(result.classes, ["home-fade"]);
  assert.equal(result.styles["--home-fade-duration"], "120ms");
  assert.equal(result.styles["--ui-scale"], "1.5");
});

test("no fade marker for disabled motion or zero duration", () => {
  assert.deepEqual(
    run({ boot: { animation: { fade: false, duration: 120 } } }).classes,
    []
  );
  assert.deepEqual(
    run({ boot: { animation: { fade: true, duration: 0 } } }).classes,
    []
  );
});

test("out-of-range or malformed boot values are ignored", () => {
  assert.equal(run({ boot: { ui_scale: 0 } }).styles["--ui-scale"], undefined);
  assert.equal(run({ boot: { ui_scale: -1 } }).styles["--ui-scale"], undefined);
  assert.equal(
    run({ boot: { ui_scale: "x" } }).styles["--ui-scale"],
    undefined
  );
  assert.equal(run({ boot: {} }).dataset.private, undefined);
});

test("a malformed boot config never breaks the page", () => {
  const result = run({ boot: "not an object" });
  assert.deepEqual(result.classes, []);
  assert.equal(result.dataset.private, undefined);
});
