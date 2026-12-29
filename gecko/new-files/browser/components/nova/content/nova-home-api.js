/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Nova Home input API.
 *
 * The page runs in two contexts: the parent chrome process for about:nova and
 * the privilegedabout child for about:home/about:newtab. It therefore uses web
 * APIs only and never talks to XPCOM directly. Chrome code feeds it through
 * window.NovaHome:
 *
 *   NovaHome.setConfig(partial)     merge a config update and notify the page
 *   NovaHome.setStats(snapshot)     replace the statistics snapshot
 *   NovaHome.setSuggestions(data)   deliver local search suggestions
 *   NovaHome.showDashboard(payload) open the statistics dialog
 *   NovaHome.on(type, callback)     subscribe: config, stats, suggestions,
 *                                  dashboard, message
 *   NovaHome.onMessage = callback  receives messages the page sends
 *   NovaHome.openUrl = callback    overrides where search and links navigate
 *
 * Config keys: search, search_engines, widgets, quick_links, shortcuts_custom,
 * recent, frequent, stats, stats_config, theme, theme_definition,
 * theme_palette, accent, background, wallpaper, home_layout, compact, gaming,
 * performance, news, animation, focus, import_onboarding, private, language,
 * ui_scale, battery_saver, reset.
 *
 * In the child process the AboutNewTab JSWindowActor must forward these calls
 * and the page's messages (ready, save_home_layout, save_wallpaper_view,
 * stats_reset, stats_dashboard, open_dashboard, ...) over its message channel.
 * Without chrome wiring the page renders from the defaults below and every
 * chrome-bound action is a no-op.
 */
(() => {
  "use strict";

  const DEFAULTS = {
    search: {
      id: "google",
      name: "Google",
      template: "https://www.google.com/search?q={query}",
    },
    search_engines: [],
    widgets: {
      search: true,
      clock: true,
      quick_links: true,
      recent_pages: false,
    },
    quick_links: [],
    shortcuts_custom: false,
    recent: [],
    frequent: [],
    stats: { available: false },
    stats_config: { show: true },
    theme: "system",
    theme_definition: null,
    theme_palette: null,
    accent: "",
    background: "",
    wallpaper: null,
    home_layout: null,
    compact: null,
    gaming: null,
    performance: null,
    news: { settings: null, items: [] },
    animation: { fade: false, duration: 0 },
    focus: { active: false, hide_widgets: false, pause_wallpaper: false },
    import_onboarding: null,
    private: false,
    language: "system",
    battery_saver: false,
  };

  const clone = value => JSON.parse(JSON.stringify(value));
  const listeners = new Map();

  function emit(type, detail) {
    for (const callback of [...(listeners.get(type) || [])]) {
      try {
        callback(detail);
      } catch (error) {
        console.error(error);
      }
    }
  }

  function safeHttpUrl(value) {
    try {
      const url = new URL(String(value));
      return url.protocol === "http:" || url.protocol === "https:"
        ? url.href
        : "";
    } catch {
      return "";
    }
  }

  const api = {
    version: 1,
    DEFAULT_CONFIG: clone(DEFAULTS),
    config: clone(DEFAULTS),
    onMessage: null,

    getConfig() {
      return this.config;
    },

    setConfig(partial) {
      if (!partial || typeof partial !== "object" || Array.isArray(partial)) {
        return this.config;
      }
      this.config = { ...this.config, ...partial };
      emit("config", this.config);
      return this.config;
    },

    setStats(snapshot) {
      this.config = { ...this.config, stats: snapshot || null };
      emit("stats", this.config.stats);
      return this.config.stats;
    },

    setSuggestions(payload) {
      const data =
        payload && typeof payload === "object" && !Array.isArray(payload)
          ? payload
          : null;
      emit("suggestions", data);
      return data;
    },

    showDashboard(payload) {
      emit("dashboard", payload || null);
    },

    send(message) {
      emit("message", message);
      if (typeof this.onMessage === "function") {
        try {
          this.onMessage(message);
        } catch (error) {
          console.error(error);
        }
      }
    },

    openUrl(url) {
      const href = safeHttpUrl(url);
      if (href) {
        location.href = href;
      }
    },

    on(type, callback) {
      if (typeof callback !== "function") {
        return () => {};
      }
      const list = listeners.get(type) || [];
      list.push(callback);
      listeners.set(type, list);
      return () => api.off(type, callback);
    },

    off(type, callback) {
      const list = listeners.get(type);
      if (!list) {
        return;
      }
      const index = list.indexOf(callback);
      if (index >= 0) {
        list.splice(index, 1);
      }
    },
  };

  window.NovaHome = api;
})();
