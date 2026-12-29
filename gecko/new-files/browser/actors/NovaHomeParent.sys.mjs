/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import * as NovaHomeCore from "chrome://browser/content/nova/nova-home-core.mjs";
import { NovaGamingService } from "chrome://browser/content/nova/NovaGamingService.sys.mjs";
import {
  clearInterval,
  setInterval,
} from "resource://gre/modules/Timer.sys.mjs";

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  PlacesUtils: "resource://gre/modules/PlacesUtils.sys.mjs",
  PrivateBrowsingUtils: "resource://gre/modules/PrivateBrowsingUtils.sys.mjs",
  SearchService: "moz-src:///toolkit/components/search/SearchService.sys.mjs",
  SessionStore: "resource:///modules/sessionstore/SessionStore.sys.mjs",
});

const PREF_PREFIX = "nova.home.";
const PREF_LAYOUT = "nova.home.layout";
const PREF_WALLPAPER = "nova.home.wallpaper";
const PREF_WALLPAPER_FILE = "nova.home.wallpaperFile";
const PREF_SEARCH_ENGINE = "nova.home.searchEngine";
const PREF_SHORTCUTS = "nova.home.shortcuts";
const PREF_ACCENT = "nova.home.accent";
const PREF_IMPORT_ONBOARDING_DONE = "nova.home.importOnboardingDone";
const PREF_NOTES = "nova.home.notes";

const THEME_PREFIX = "nova.theme.";
const THEME_MODE = "nova.theme.mode";
const THEME_ACCENT = "nova.theme.accent";
const THEME_MOTION = "nova.theme.motion";
const THEME_GAMING = "nova.theme.gaming";
const THEME_EVERYDAY = "nova.theme.everyday";
const THEME_COMMUNITY = "nova.theme.community";
const THEME_MODE_VALUES = ["system", "light", "dark"];
const THEME_MOTION_VALUES = ["full", "reduced"];
const MAX_THEME_DOCUMENT_CHARS = 16384;

const QUICK_LINKS_LIMIT = 8;
const RECENT_LIMIT = 8;
const FREQUENT_LIMIT = 8;
const SUGGESTIONS_LIMIT = 8;
const SUGGESTION_ROWS = 32;
const MAX_WALLPAPER_BYTES = 8 * 1024 * 1024;

export class NovaHomeParent extends JSWindowActorParent {
  #isPrivate = false;
  #gamingRefresh = null;
  #ephemeralNotes = [];

  async receiveMessage(message) {
    switch (message.name) {
      case "NovaHome:Init": {
        this.#isPrivate = message.data?.private === true;
        NovaGamingService.start();
        if (!this.#gamingRefresh) {
          this.#gamingRefresh = setInterval(() => {
            this.#send("NovaHome:Config", {
              config: {
                gaming: NovaGamingService.snapshot(this.#isPrivate),
              },
            });
          }, 5000);
        }
        let config = await this.#config(this.#isPrivate);
        this.#send("NovaHome:Config", { config });
        break;
      }
      case "NovaHome:PageMessage":
        try {
          await this.#pageMessage(message.data);
        } catch (error) {
          console.error("Nova Home: page message failed", error);
        }
        break;
    }
  }

  didDestroy() {
    if (this.#gamingRefresh) {
      clearInterval(this.#gamingRefresh);
      this.#gamingRefresh = null;
    }
  }

  #send(name, data) {
    try {
      this.sendAsyncMessage(name, data);
    } catch {
      // The page navigated away while an async operation was running.
    }
  }

  async #config(isPrivate) {
    NovaGamingService.start();
    let config = { private: isPrivate };
    config.import_onboarding = {
      show:
        !isPrivate &&
        !Services.prefs.getBoolPref(PREF_IMPORT_ONBOARDING_DONE, false),
    };

    try {
      let search = await this.#search(isPrivate);
      config.search = search.current;
      config.search_engines = search.engines;
    } catch (error) {
      console.error("Nova Home: search engine unavailable", error);
    }

    try {
      config.shortcuts_custom = this.#shortcutList() !== null;
      config.quick_links = await this.#withFavicons(await this.#quickLinks());
    } catch (error) {
      console.error("Nova Home: quick links unavailable", error);
    }

    if (!isPrivate) {
      try {
        config.recent = await this.#withFavicons(await this.#recentHistory());
      } catch (error) {
        console.error("Nova Home: recent history unavailable", error);
      }
      try {
        config.frequent = await this.#withFavicons(await this.#frequentSites());
      } catch (error) {
        console.error("Nova Home: frequent sites unavailable", error);
      }
    }

    config.home_layout = NovaHomeCore.sanitizeLayout(
      this.#readJsonPref(PREF_LAYOUT)
    );
    config.notes = this.#notes(isPrivate);
    config.saved_groups = this.#savedGroups(isPrivate);
    config.wallpaper = await this.#wallpaper();
    config.accent = NovaHomeCore.normalizeAccent(
      this.#themeString(THEME_ACCENT) || this.#themeString(PREF_ACCENT)
    );
    config.theme_config = this.#themeConfig();
    config.performance = await this.#performance();
    config.gaming = NovaGamingService.snapshot(isPrivate);
    config.stats = await this.#stats(isPrivate);
    return config;
  }

  #notes(isPrivate) {
    if (isPrivate) {
      return this.#ephemeralNotes;
    }
    try {
      let parsed = JSON.parse(Services.prefs.getStringPref(PREF_NOTES, "[]"));
      return NovaHomeCore.sanitizeNotes(parsed).notes;
    } catch {
      return [];
    }
  }

  #savedGroups(isPrivate) {
    if (isPrivate) {
      return [];
    }
    try {
      return lazy.SessionStore.getSavedTabGroups()
        .slice(0, 12)
        .map(group => ({
          id: String(group.id || "").slice(0, 128),
          name: NovaHomeCore.sanitizeTitle(group.name, "Saved tab group"),
          tab_count: Array.isArray(group.tabs) ? group.tabs.length : 0,
        }))
        .filter(group => group.id);
    } catch (error) {
      console.error("Nova Home: saved tab groups unavailable", error);
      return [];
    }
  }

  #restoreSavedGroup(message) {
    if (this.#isPrivate) {
      return;
    }
    let groupId = String(message.id || "");
    if (
      !groupId ||
      groupId.length > 128 ||
      !lazy.SessionStore.getSavedTabGroups().some(
        group => String(group.id) === groupId
      )
    ) {
      return;
    }
    let window = this.manager.browsingContext.topChromeWindow;
    if (!window || lazy.PrivateBrowsingUtils.isWindowPrivate(window)) {
      return;
    }
    lazy.SessionStore.openSavedTabGroup(groupId, window);
  }

  #themeString(name) {
    try {
      return Services.prefs.getStringPref(name, "");
    } catch {
      return "";
    }
  }

  #themeDocument(name) {
    const value = this.#themeString(name);
    return value && value.length <= MAX_THEME_DOCUMENT_CHARS ? value : "";
  }

  #themeConfig() {
    return {
      mode: this.#themeString(THEME_MODE),
      accent: this.#themeString(THEME_ACCENT) || this.#themeString(PREF_ACCENT),
      motion: this.#themeString(THEME_MOTION),
      gaming: this.#themeDocument(THEME_GAMING),
      everyday: this.#themeDocument(THEME_EVERYDAY),
      community: this.#themeDocument(THEME_COMMUNITY),
    };
  }

  #sendThemeConfig() {
    this.#send("NovaHome:Config", {
      config: {
        accent: NovaHomeCore.normalizeAccent(
          this.#themeString(THEME_ACCENT) || this.#themeString(PREF_ACCENT)
        ),
        theme_config: this.#themeConfig(),
      },
    });
  }

  async #search(isPrivate) {
    let engines = await lazy.SearchService.getEngines();
    let defaultEngine = isPrivate
      ? await lazy.SearchService.getDefaultPrivate()
      : await lazy.SearchService.getDefault();
    let list = [];
    for (let engine of engines) {
      try {
        let submission = engine.getSubmission("NOVA_QUERY");
        if (!submission?.uri || submission.postData) {
          continue;
        }
        list.push({
          id: engine.id,
          name: engine.name,
          template: submission.uri.spec.replace("NOVA_QUERY", "{query}"),
        });
      } catch {
        // An engine without a web submission cannot be used here.
      }
    }
    if (!list.length) {
      throw new Error("No search engine with a web submission");
    }
    let stored = Services.prefs.getStringPref(PREF_SEARCH_ENGINE, "");
    let current =
      list.find(engine => engine.id === stored) ||
      list.find(engine => engine.id === defaultEngine?.id) ||
      list[0];
    return {
      current: {
        id: current.id,
        name: current.name,
        template: current.template,
      },
      engines: list,
    };
  }

  async #stats(isPrivate) {
    let stats = { available: false, private: isPrivate };
    try {
      let service = Cc["@mozilla.org/tracking-db-service;1"].getService(
        Ci.nsITrackingDBService
      );
      let now = new Date();
      let from = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      let rows = await service.getEventsByDateRange(from, now);
      let ids = Ci.nsITrackingDBService;
      let days = new Map();
      for (let row of rows) {
        let date = String(row.getResultByName("timestamp")).slice(0, 10);
        let type = row.getResultByName("type");
        let count = row.getResultByName("count") || 0;
        let day = days.get(date) || {
          date,
          network: 0,
          trackers: 0,
          cookies: 0,
          ads: 0,
          cosmetic: 0,
          other: 0,
        };
        day.network += count;
        if (type == ids.TRACKING_COOKIES_ID) {
          day.cookies += count;
        } else if (type == ids.OTHER_COOKIES_BLOCKED_ID) {
          day.other += count;
        } else {
          day.trackers += count;
        }
        days.set(date, day);
      }
      let list = [...days.values()].sort((a, b) =>
        a.date.localeCompare(b.date)
      );
      let todayKey = now.toISOString().slice(0, 10);
      let today = days.get(todayKey) || {
        network: 0,
        trackers: 0,
        cookies: 0,
        ads: 0,
        cosmetic: 0,
        other: 0,
      };
      stats = {
        available: true,
        private: isPrivate,
        collecting: true,
        today,
        days: list,
      };
    } catch (error) {
      console.error("Nova Home: statistics unavailable", error);
    }
    return stats;
  }

  async #performance() {
    try {
      let parent = await ChromeUtils.requestProcInfo();
      let processes = [parent, ...(parent.children || [])];
      let memory = processes.reduce(
        (total, process) => total + Number(process.memory || 0),
        0
      );
      return {
        available: true,
        process_count: processes.length,
        working_set_mb: memory / (1024 * 1024),
        complete: true,
      };
    } catch (error) {
      console.error("Nova Home: performance metrics unavailable", error);
      return null;
    }
  }

  async #toolbarBookmarks() {
    let db = await lazy.PlacesUtils.promiseDBConnection();
    let rows = await db.executeCached(
      `SELECT b.title, p.url
         FROM moz_bookmarks b
         JOIN moz_places p ON p.id = b.fk
        WHERE b.parent = (SELECT id FROM moz_bookmarks WHERE guid = :toolbar)
          AND b.type = 1
        ORDER BY b.position
        LIMIT :limit`,
      { toolbar: "toolbar_____", limit: QUICK_LINKS_LIMIT }
    );
    return rows.map(row => {
      let url = row.getResultByName("url");
      return { title: row.getResultByName("title") || url, url };
    });
  }

  #shortcutList() {
    let raw = Services.prefs.getStringPref(PREF_SHORTCUTS, "");
    if (!raw) {
      return null;
    }
    try {
      let result = NovaHomeCore.sanitizeShortcutList(JSON.parse(raw));
      return result.ok ? result.list : null;
    } catch {
      return null;
    }
  }

  async #quickLinks() {
    let shortcuts = this.#shortcutList();
    if (shortcuts !== null) {
      return shortcuts;
    }
    return this.#toolbarBookmarks();
  }

  async #recentHistory() {
    let db = await lazy.PlacesUtils.promiseDBConnection();
    let rows = await db.executeCached(
      `SELECT title, url
         FROM moz_places
        WHERE hidden = 0 AND last_visit_date NOT NULL
          AND (url LIKE :http OR url LIKE :https)
        ORDER BY last_visit_date DESC
        LIMIT :limit`,
      { limit: RECENT_LIMIT, http: "http://%", https: "https://%" }
    );
    return rows.map(row => {
      let url = row.getResultByName("url");
      return { title: row.getResultByName("title") || url, url };
    });
  }

  async #frequentSites() {
    let db = await lazy.PlacesUtils.promiseDBConnection();
    let rows = await db.executeCached(
      `SELECT title, url
         FROM moz_places
        WHERE hidden = 0 AND frecency > 0 AND visit_count > 0
          AND (url LIKE :http OR url LIKE :https)
        ORDER BY frecency DESC
        LIMIT :limit`,
      { limit: FREQUENT_LIMIT, http: "http://%", https: "https://%" }
    );
    return rows.map(row => {
      let url = row.getResultByName("url");
      return { title: row.getResultByName("title") || url, url };
    });
  }

  async #suggestions(query) {
    let db = await lazy.PlacesUtils.promiseDBConnection();
    let rows = await db.executeCached(
      `SELECT title, url
         FROM moz_places
        WHERE hidden = 0
          AND (url LIKE :pattern ESCAPE '\\' OR title LIKE :pattern ESCAPE '\\')
          AND (url LIKE :http OR url LIKE :https)
        ORDER BY frecency DESC, visit_count DESC
        LIMIT :rows`,
      {
        pattern: `%${NovaHomeCore.escapeLike(query)}%`,
        rows: SUGGESTION_ROWS,
        http: "http://%",
        https: "https://%",
      }
    );
    let items = [];
    let seen = new Set();
    for (let row of rows) {
      let item = NovaHomeCore.sanitizeSuggestion({
        title: row.getResultByName("title"),
        url: row.getResultByName("url"),
      });
      if (item && !seen.has(item.url)) {
        seen.add(item.url);
        items.push(item);
      }
      if (items.length >= SUGGESTIONS_LIMIT) {
        break;
      }
    }
    return items;
  }

  async #favicon(url) {
    if (!/^https?:/i.test(String(url || ""))) {
      return "";
    }
    try {
      let favicon = await lazy.PlacesUtils.favicons.getFaviconForPage(
        Services.io.newURI(url)
      );
      let spec = favicon?.dataURI?.spec || "";
      return /^data:image\//.test(spec) ? spec : "";
    } catch {
      return "";
    }
  }

  async #withFavicons(items) {
    let cache = new Map();
    return Promise.all(
      items.map(async item => {
        if (!cache.has(item.url)) {
          cache.set(item.url, this.#favicon(item.url));
        }
        let icon = await cache.get(item.url);
        return icon ? { ...item, icon } : item;
      })
    );
  }

  async #wallpaper() {
    let view =
      NovaHomeCore.sanitizeWallpaperView(this.#readJsonPref(PREF_WALLPAPER)) ||
      {};
    let file = Services.prefs.getStringPref(PREF_WALLPAPER_FILE, "");
    let wallpaper = {
      enabled: false,
      kind: "none",
      source: "",
      file,
      brightness: view.brightness ?? 70,
      blur: view.blur ?? 0,
      pause_when_hidden: true,
      reduced_motion: "pause",
    };
    if (!file) {
      return wallpaper;
    }
    let source = await this.#wallpaperDataURL(file);
    if (!source) {
      return wallpaper;
    }
    return { ...wallpaper, enabled: true, kind: "image", source };
  }

  async #wallpaperDataURL(path) {
    let mime = NovaHomeCore.wallpaperMime(path);
    if (!mime) {
      return "";
    }
    try {
      let info = await IOUtils.stat(path);
      if (info.type !== "regular" || info.size > MAX_WALLPAPER_BYTES) {
        return "";
      }
      let bytes = await IOUtils.read(path, { maxBytes: MAX_WALLPAPER_BYTES });
      return `data:${mime};base64,${NovaHomeCore.base64Encode(bytes)}`;
    } catch (error) {
      console.error("Nova Home: wallpaper unreadable", error);
      return "";
    }
  }

  async #acceptWallpaperPath(value) {
    let path = NovaHomeCore.sanitizeWallpaperPath(value);
    if (!path) {
      return "";
    }
    try {
      let info = await IOUtils.stat(path);
      if (info.type !== "regular" || info.size > MAX_WALLPAPER_BYTES) {
        return "";
      }
    } catch {
      return "";
    }
    return path;
  }

  async #pickWallpaper() {
    let picker = Cc["@mozilla.org/filepicker;1"].createInstance(
      Ci.nsIFilePicker
    );
    picker.init(
      this.browsingContext,
      "Choose a wallpaper",
      Ci.nsIFilePicker.modeOpen
    );
    picker.appendFilters(Ci.nsIFilePicker.filterImages);
    picker.appendFilter(
      "Nova wallpapers",
      "*.png;*.jpg;*.jpeg;*.gif;*.webp;*.bmp;*.avif"
    );
    let result = await new Promise(resolve => picker.open(resolve));
    if (result === Ci.nsIFilePicker.returnCancel || !picker.file) {
      return "";
    }
    return this.#acceptWallpaperPath(picker.file.path);
  }

  #readJsonPref(name) {
    try {
      let value = Services.prefs.getStringPref(name, "");
      return value ? JSON.parse(value) : null;
    } catch {
      return null;
    }
  }

  #clearPref(name) {
    try {
      Services.prefs.clearUserPref(name);
    } catch {
      // No user value to clear.
    }
  }

  #clearHomePrefs() {
    for (let name of Services.prefs.getChildList(PREF_PREFIX)) {
      this.#clearPref(name);
    }
  }

  #themeMessage(message) {
    switch (message.type) {
      case "save_theme_mode": {
        let mode = String(message.mode || "");
        if (!THEME_MODE_VALUES.includes(mode)) {
          return true;
        }
        if (mode === "system") {
          this.#clearPref(THEME_MODE);
        } else {
          Services.prefs.setStringPref(THEME_MODE, mode);
        }
        this.#sendThemeConfig();
        return true;
      }
      case "save_theme_motion": {
        let motion = String(message.motion || "");
        if (motion === "") {
          this.#clearPref(THEME_MOTION);
        } else if (THEME_MOTION_VALUES.includes(motion)) {
          Services.prefs.setStringPref(THEME_MOTION, motion);
        } else {
          return true;
        }
        this.#sendThemeConfig();
        return true;
      }
      case "save_theme_community": {
        let json = String(message.json || "");
        if (!json || json.length > MAX_THEME_DOCUMENT_CHARS) {
          return true;
        }
        let parsed;
        try {
          parsed = JSON.parse(json);
        } catch {
          return true;
        }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return true;
        }
        Services.prefs.setStringPref(THEME_COMMUNITY, JSON.stringify(parsed));
        this.#sendThemeConfig();
        return true;
      }
      case "reset_theme": {
        for (let name of Services.prefs.getChildList(THEME_PREFIX)) {
          this.#clearPref(name);
        }
        this.#clearPref(PREF_ACCENT);
        this.#sendThemeConfig();
        return true;
      }
      default:
        return false;
    }
  }

  async #pageMessage(message) {
    if (!message || typeof message !== "object" || Array.isArray(message)) {
      return;
    }
    if (this.#themeMessage(message)) {
      return;
    }
    switch (message.type) {
      case "save_home_layout": {
        let layout = NovaHomeCore.sanitizeLayout(message.layout);
        if (layout) {
          Services.prefs.setStringPref(PREF_LAYOUT, JSON.stringify(layout));
        }
        break;
      }
      case "save_notes": {
        let result = NovaHomeCore.sanitizeNotes(message.notes);
        if (!result.ok) {
          return;
        }
        if (this.#isPrivate) {
          this.#ephemeralNotes = result.notes;
        } else {
          Services.prefs.setStringPref(
            PREF_NOTES,
            JSON.stringify(result.notes)
          );
        }
        this.#send("NovaHome:Config", {
          config: { notes: result.notes },
        });
        break;
      }
      case "restore_saved_group": {
        this.#restoreSavedGroup(message);
        break;
      }
      case "save_wallpaper_view": {
        let view = NovaHomeCore.sanitizeWallpaperView(message);
        if (view) {
          Services.prefs.setStringPref(PREF_WALLPAPER, JSON.stringify(view));
        }
        break;
      }
      case "save_search_engine": {
        let id = NovaHomeCore.sanitizeSearchEngineId(message.id);
        if (!id) {
          return;
        }
        let engines = await lazy.SearchService.getEngines();
        if (!engines.some(engine => engine.id === id)) {
          return;
        }
        Services.prefs.setStringPref(PREF_SEARCH_ENGINE, id);
        break;
      }
      case "search_suggestions": {
        let query = NovaHomeCore.sanitizeQuery(message.query);
        let requestId = NovaHomeCore.sanitizeRequestId(message.requestId);
        if (!query || requestId === null) {
          return;
        }
        // Private windows never surface Places history or bookmarks.
        let items = this.#isPrivate ? [] : await this.#suggestions(query);
        this.#send("NovaHome:Suggestions", { requestId, query, items });
        break;
      }
      case "save_shortcuts": {
        let result = NovaHomeCore.sanitizeShortcutList(message.shortcuts);
        if (!result.ok) {
          return;
        }
        Services.prefs.setStringPref(
          PREF_SHORTCUTS,
          JSON.stringify(result.list)
        );
        this.#send("NovaHome:Config", {
          config: {
            quick_links: await this.#withFavicons(result.list),
            shortcuts_custom: true,
          },
        });
        break;
      }
      case "reset_shortcuts": {
        this.#clearPref(PREF_SHORTCUTS);
        this.#send("NovaHome:Config", {
          config: {
            quick_links: await this.#withFavicons(await this.#quickLinks()),
            shortcuts_custom: false,
          },
        });
        break;
      }
      case "set_wallpaper_file": {
        let path = await this.#acceptWallpaperPath(message.path);
        if (!path) {
          return;
        }
        Services.prefs.setStringPref(PREF_WALLPAPER_FILE, path);
        this.#send("NovaHome:Config", {
          config: { wallpaper: await this.#wallpaper() },
        });
        break;
      }
      case "pick_wallpaper": {
        let path = await this.#pickWallpaper();
        if (!path) {
          return;
        }
        Services.prefs.setStringPref(PREF_WALLPAPER_FILE, path);
        this.#send("NovaHome:Config", {
          config: { wallpaper: await this.#wallpaper() },
        });
        break;
      }
      case "clear_wallpaper": {
        this.#clearPref(PREF_WALLPAPER_FILE);
        this.#send("NovaHome:Config", {
          config: { wallpaper: await this.#wallpaper() },
        });
        break;
      }
      case "save_accent": {
        let accent = NovaHomeCore.normalizeAccent(message.color);
        if (accent) {
          Services.prefs.setStringPref(THEME_ACCENT, accent);
          this.#clearPref(PREF_ACCENT);
        }
        this.#sendThemeConfig();
        break;
      }
      case "reset_accent": {
        this.#clearPref(THEME_ACCENT);
        this.#clearPref(PREF_ACCENT);
        this.#sendThemeConfig();
        break;
      }
      case "reset_home": {
        this.#clearHomePrefs();
        this.#ephemeralNotes = [];
        let config = await this.#config(this.#isPrivate);
        config.reset = true;
        this.#send("NovaHome:Config", { config });
        break;
      }
      case "gaming_toggle": {
        if (this.#isPrivate) {
          return;
        }
        NovaGamingService.setGaming(message.enabled === true);
        this.#send("NovaHome:Config", {
          config: { gaming: NovaGamingService.snapshot(this.#isPrivate) },
        });
        break;
      }
      case "boost_toggle": {
        if (this.#isPrivate) {
          return;
        }
        NovaGamingService.setBoost(message.enabled === true);
        this.#send("NovaHome:Config", {
          config: { gaming: NovaGamingService.snapshot(this.#isPrivate) },
        });
        break;
      }
      case "boost_now": {
        if (this.#isPrivate) {
          return;
        }
        NovaGamingService.optimizeNow();
        this.#send("NovaHome:Config", {
          config: { gaming: NovaGamingService.snapshot(this.#isPrivate) },
        });
        break;
      }
      case "import_onboarding": {
        if (this.#isPrivate || !["open", "skip"].includes(message.action)) {
          return;
        }
        if (message.action === "skip") {
          Services.prefs.setBoolPref(PREF_IMPORT_ONBOARDING_DONE, true);
          this.#send("NovaHome:Config", {
            config: { import_onboarding: { show: false } },
          });
          return;
        }
        let window = Services.wm.getMostRecentWindow("navigator:browser");
        window?.openPreferences("paneGeneral");
        break;
      }
    }
  }
}
