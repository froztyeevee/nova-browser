/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import {
  clearInterval,
  setInterval,
} from "resource://gre/modules/Timer.sys.mjs";

const PREF_GAMING = "nova.gaming.enabled";
const PREF_BOOST = "nova.boost.enabled";
const PREF_PROTECTED = "nova.gaming.protectedTabs";
const TICK_MS = 30_000;

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  PrivateBrowsingUtils: "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
  webrtcUI: "resource:///modules/webrtcUI.sys.mjs",
});

class NovaGamingServiceImpl {
  #windows = new WeakSet();
  #previousTabs = new WeakMap();
  #timer = null;
  #lastAction = 0;

  start() {
    if (!this.#timer) {
      Services.obs.addObserver(this, "domwindowopened");
      Services.obs.addObserver(this, "quit-application-granted");
      for (const win of Services.wm.getEnumerator("navigator:browser")) {
        this.#attachWindow(win);
      }
      this.#timer = setInterval(() => this.#tick(), TICK_MS);
    }
    return this.snapshot();
  }

  observe(subject, topic) {
    if (topic === "domwindowopened") {
      subject.addEventListener("load", () => this.#attachWindow(subject), {
        once: true,
      });
    } else if (topic === "quit-application-granted") {
      this.stop();
    }
  }

  stop() {
    if (this.#timer) {
      clearInterval(this.#timer);
      this.#timer = null;
    }
    Services.obs.removeObserver(this, "domwindowopened");
    Services.obs.removeObserver(this, "quit-application-granted");
  }

  #attachWindow(win) {
    if (this.#windows.has(win) || !win.gBrowser) {
      return;
    }
    this.#windows.add(win);
    this.#previousTabs.set(win, win.gBrowser.selectedTab);
    win.gBrowser.tabContainer.addEventListener("TabSelect", event => {
      const previous = this.#previousTabs.get(win);
      const current = event.target;
      this.#previousTabs.set(win, current);
      if (this.#gamingEnabled() && previous && previous !== current) {
        this.#discard(previous, "gaming");
      }
    });
  }

  #gamingEnabled() {
    return Services.prefs.getBoolPref(PREF_GAMING, false);
  }

  #boostEnabled() {
    return Services.prefs.getBoolPref(PREF_BOOST, false);
  }

  #protectedURLs() {
    try {
      const values = JSON.parse(
        Services.prefs.getStringPref(PREF_PROTECTED, "[]")
      );
      return new Set(Array.isArray(values) ? values : []);
    } catch {
      return new Set();
    }
  }

  #eligible(tab, gBrowser) {
    const browser = tab?.linkedBrowser;
    if (
      !browser ||
      tab.selected ||
      tab.pinned ||
      tab.soundPlaying ||
      tab.hasAttribute("busy") ||
      tab.undiscardable ||
      !browser.isConnected ||
      browser.docShell?.busyFlags
    ) {
      return false;
    }
    if (lazy.PrivateBrowsingUtils.isBrowserPrivate(browser)) {
      return false;
    }
    if (this.#protectedURLs().has(browser.currentURI?.prePath)) {
      return false;
    }
    if (
      lazy.webrtcUI.browserHasStreams(browser) ||
      browser.browsingContext?.currentWindowGlobal?.hasActivePeerConnections()
    ) {
      return false;
    }
    return gBrowser.tabs.includes(tab);
  }

  #discard(tab, source) {
    const win = tab?.ownerGlobal;
    const gBrowser = win?.gBrowser;
    if (!this.#eligible(tab, gBrowser)) {
      return false;
    }
    try {
      const discarded = gBrowser.discardBrowser(tab);
      if (discarded) {
        tab.setAttribute("nova-unload-source", source);
        this.#lastAction = Date.now();
      }
      return !!discarded;
    } catch (error) {
      console.error("Nova tab unload failed", error);
      return false;
    }
  }

  #tick() {
    if (!this.#boostEnabled()) {
      return;
    }
    for (const win of Services.wm.getEnumerator("navigator:browser")) {
      for (const tab of win.gBrowser.tabs) {
        this.#discard(tab, "boost");
      }
    }
  }

  setGaming(enabled) {
    Services.prefs.setBoolPref(PREF_GAMING, !!enabled);
    return this.snapshot();
  }

  setBoost(enabled) {
    Services.prefs.setBoolPref(PREF_BOOST, !!enabled);
    if (enabled) {
      this.#tick();
    }
    return this.snapshot();
  }

  optimizeNow() {
    const before = this.snapshot().sleeping;
    for (const win of Services.wm.getEnumerator("navigator:browser")) {
      for (const tab of win.gBrowser.tabs) {
        this.#discard(tab, "boost");
      }
    }
    return {
      ...this.snapshot(),
      newlySleeping: this.snapshot().sleeping - before,
    };
  }

  snapshot(privateContext = false) {
    let tabs = 0;
    let sleeping = 0;
    let protectedCount = 0;
    let active = 0;
    if (privateContext) {
      return {
        active: this.#gamingEnabled(),
        nova_boost: this.#boostEnabled(),
        auto_active: false,
        auto_reason: "",
        tab_count: 0,
        active_tabs: 0,
        suspended_tabs: 0,
        protected_tabs: 0,
        last_optimization: null,
      };
    }
    for (const win of Services.wm.getEnumerator("navigator:browser")) {
      if (lazy.PrivateBrowsingUtils.isWindowPrivate(win)) {
        continue;
      }
      for (const tab of win.gBrowser.tabs) {
        tabs++;
        if (tab.selected) {
          active++;
        }
        if (
          tab.hasAttribute("pending") ||
          tab.linkedBrowser?.isConnected === false
        ) {
          sleeping++;
        }
        if (
          tab.pinned ||
          tab.undiscardable ||
          this.#protectedURLs().has(tab.linkedBrowser?.currentURI?.prePath)
        ) {
          protectedCount++;
        }
      }
    }
    return {
      active: this.#gamingEnabled(),
      nova_boost: this.#boostEnabled(),
      auto_active: false,
      auto_reason: "",
      tab_count: tabs,
      active_tabs: active,
      suspended_tabs: sleeping,
      protected_tabs: protectedCount,
      last_optimization: this.#lastAction || null,
    };
  }
}

export const NovaGamingService = new NovaGamingServiceImpl();
