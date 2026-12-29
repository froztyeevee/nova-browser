/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Applies the resolved Nova theme to the browser chrome.
 *
 * Prefs are read with their defaults in code (schemas: system/light/dark,
 * accent #rrggbb, motion full/reduced or unset to follow the OS). Private
 * windows keep the red edition. The validation and resolution rules live in
 * nova-theme-core.mjs, shared with Nova Home. */
/* global ChromeUtils, Services */

(() => {
  "use strict";

  let core;
  let PrivateBrowsingUtils;
  try {
    core = ChromeUtils.importESModule(
      "chrome://browser/content/nova/nova-theme-core.mjs"
    );
    ({ PrivateBrowsingUtils } = ChromeUtils.importESModule(
      "resource://gre/modules/PrivateBrowsingUtils.sys.mjs"
    ));
  } catch (error) {
    console.error("Nova theme: module unavailable", error);
    return;
  }

  const PREF_PREFIX = "nova.theme.";
  const PREF_MODE = "nova.theme.mode";
  const PREF_ACCENT = "nova.theme.accent";
  const PREF_ACCENT_LEGACY = "nova.home.accent";
  const PREF_MOTION = "nova.theme.motion";
  const PREF_GAMING = "nova.theme.gaming";
  const PREF_EVERYDAY = "nova.theme.everyday";
  const PREF_COMMUNITY = "nova.theme.community";

  const root = document.documentElement;
  const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");
  const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

  function pref(name) {
    try {
      return Services.prefs.getStringPref(name, "");
    } catch {
      return "";
    }
  }

  function isPrivateWindow() {
    try {
      return PrivateBrowsingUtils.isWindowPrivate(window);
    } catch {
      return false;
    }
  }

  function apply() {
    const isPrivate = isPrivateWindow();
    const resolved = core.resolveTheme({
      mode: pref(PREF_MODE),
      accent: pref(PREF_ACCENT) || pref(PREF_ACCENT_LEGACY),
      motion: pref(PREF_MOTION),
      gaming: pref(PREF_GAMING),
      everyday: pref(PREF_EVERYDAY),
      community: pref(PREF_COMMUNITY),
      gamingActive: root.dataset.novaMode === "gaming",
      systemDark: darkQuery.matches,
      osReducedMotion: motionQuery.matches,
      private: isPrivate,
    });
    for (const name of core.CSS_VARIABLE_NAMES) {
      const value = resolved.cssVars[name];
      if (value) {
        root.style.setProperty(name, value);
      } else {
        root.style.removeProperty(name);
      }
    }
    root.dataset.novaTheme = resolved.mode;
    root.dataset.novaMotion = resolved.motion;
    if (resolved.variant) {
      root.dataset.novaVariant = resolved.variant;
    } else {
      delete root.dataset.novaVariant;
    }
    if (isPrivate) {
      root.dataset.novaPrivate = "true";
    } else {
      delete root.dataset.novaPrivate;
    }
  }

  const onPrefChange = () => apply();
  Services.prefs.addObserver(PREF_PREFIX, onPrefChange);
  Services.prefs.addObserver(PREF_ACCENT_LEGACY, onPrefChange);
  darkQuery.addEventListener("change", onPrefChange);
  motionQuery.addEventListener("change", onPrefChange);

  window.addEventListener(
    "unload",
    () => {
      Services.prefs.removeObserver(PREF_PREFIX, onPrefChange);
      Services.prefs.removeObserver(PREF_ACCENT_LEGACY, onPrefChange);
    },
    { once: true }
  );

  apply();
  document.addEventListener("DOMContentLoaded", apply, { once: true });
  window.addEventListener("load", apply, { once: true });
})();
