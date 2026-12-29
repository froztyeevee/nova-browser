/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

(() => {
  const $ = id => document.getElementById(id);

  // The clock starts before anything else initializes and owns exactly one
  // timer, so it keeps working when another widget or the Home API fails.
  let clockTimer = null;

  function tickClock() {
    const now = new Date();
    const clock = $("clock");
    const date = $("date");
    if (clock) {
      clock.textContent = now.toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
    }
    if (date) {
      date.textContent = now.toLocaleDateString([], {
        weekday: "long",
        month: "long",
        day: "numeric",
      });
    }
  }

  function startClock() {
    tickClock();
    if (clockTimer === null) {
      clockTimer = setInterval(tickClock, 1000);
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      tickClock();
    }
  });
  window.addEventListener("pageshow", tickClock);
  window.addEventListener("focus", tickClock);
  startClock();

  const core = window.NovaStats;
  const custom = window.NovaCustomize;
  const api = window.NovaHome ?? {
    getConfig: () => ({}),
    on: () => {},
    openUrl: () => {},
    send: () => {},
  };
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const systemLight = window.matchMedia("(prefers-color-scheme: light)");
  const WIDGET_LABELS = {
    clock: "Clock and date",
    search: "Search box",
    quick_links: "Quick links",
    recent: "Recently visited",
    frequent: "Frequently visited",
    notes: "Quick notes",
    stats: "Statistics",
    gaming: "Gaming info",
    performance: "Performance dashboard",
    dashboard: "Nova Dashboard",
    news: "Gaming news",
  };

  const tt = (text, vars) => {
    let out = String(text);
    for (const [name, value] of Object.entries(vars || {})) {
      out = out.replaceAll(`{${name}}`, String(value));
    }
    return out;
  };
  const locale = core.detectLocale(navigator.languages || [navigator.language]);
  const localeTag = () => (locale === "sv" ? "sv-SE" : "en-US");

  let data = { ...api.getConfig() };
  data.notes = Array.isArray(data.notes) ? data.notes : [];
  const counterValues = new Map();
  let dashboardData = null;
  let dashboardRange = "today";
  let layout = custom.normalizeLayout(data.home_layout);
  let wallpaperUserPaused = false;
  let layoutTimer = null;
  let wallpaperTimer = null;
  let notesSaveTimer = null;
  let undoDeleteTimer = null;
  let selectedNoteId = null;
  let deletedNote = null;
  let draggedWidget = null;
  const newsPlatformFilter = new Set();
  let newsFilterInitialized = false;

  const send = message => api.send(message);

  function hostOf(url) {
    try {
      return new URL(url).host;
    } catch {
      return url;
    }
  }

  // Only web addresses become live links. Stored or synced data must never
  // turn into javascript:/data:/file: navigation in this privileged page.
  function safeLinkHref(url) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === "http:" || parsed.protocol === "https:"
        ? parsed.href
        : "";
    } catch {
      return "";
    }
  }

  // Favicons come from Places as data URLs. Anything else is ignored so a
  // remote or exotic URI can never be loaded by this privileged page.
  function safeIconSource(value) {
    const text = String(value || "");
    return /^data:image\/[a-zA-Z0-9.+-]+[;,]/.test(text) ? text : "";
  }

  function linkItem(item) {
    const a = document.createElement("a");
    a.className = "link";
    const href = safeLinkHref(item.url);
    if (href) {
      a.href = href;
    } else {
      a.removeAttribute("href");
    }
    const initial = document.createElement("span");
    initial.className = "initial";
    initial.setAttribute("aria-hidden", "true");
    const initialText = document.createElement("span");
    initialText.className = "initial-text";
    initialText.textContent =
      (item.title || hostOf(item.url) || "N").trim().charAt(0).toUpperCase() ||
      "N";
    initial.append(initialText);
    const icon = safeIconSource(item.icon);
    if (icon) {
      const image = document.createElement("img");
      image.className = "favicon";
      image.alt = "";
      image.decoding = "async";
      image.addEventListener("load", () => {
        initialText.hidden = true;
      });
      image.addEventListener("error", () => image.remove());
      image.src = icon;
      initial.append(image);
    }
    const text = document.createElement("span");
    text.className = "link-text";
    const title = document.createElement("span");
    title.className = "link-title";
    title.textContent = item.title || item.url;
    const host = document.createElement("span");
    host.className = "link-host";
    host.textContent = hostOf(item.url);
    text.append(title, host);
    a.append(initial, text);
    return a;
  }

  function renderLinks() {
    const items = list =>
      (Array.isArray(list) ? list : []).filter(
        item => item && typeof item === "object"
      );
    const quick = $("quick-links");
    if (quick) {
      quick.replaceChildren(...items(data.quick_links).map(linkItem));
    }
    const recent = $("recent");
    if (recent) {
      recent.replaceChildren(...items(data.recent).map(linkItem));
    }
    const frequent = $("frequent");
    if (frequent) {
      frequent.replaceChildren(...items(data.frequent).map(linkItem));
    }
  }

  // ---- search engine and local suggestions ------------------------------

  function searchEngines() {
    return Array.isArray(data.search_engines) ? data.search_engines : [];
  }

  function renderSearchEngines() {
    const select = $("search-engine");
    if (!select) {
      return;
    }
    const engines = searchEngines().filter(
      engine => engine && typeof engine.id === "string"
    );
    select.replaceChildren(
      ...engines.map(engine => {
        const option = document.createElement("option");
        option.value = engine.id;
        option.textContent = String(engine.name || engine.id);
        option.selected = engine.id === data.search?.id;
        return option;
      })
    );
    select.hidden = engines.length < 2;
  }

  let suggestionTimer = null;
  let suggestionRequest = 0;
  let suggestionItems = [];
  let suggestionIndex = -1;

  function closeSuggestions() {
    const list = $("search-suggestions");
    if (list) {
      list.hidden = true;
      list.replaceChildren();
    }
    suggestionItems = [];
    suggestionIndex = -1;
    $("search-input")?.setAttribute("aria-expanded", "false");
  }

  function chooseSuggestion(index) {
    const item = suggestionItems[index];
    if (!item) {
      return;
    }
    closeSuggestions();
    $("search-input").value = item.title || item.url;
    api.openUrl(item.url);
  }

  function highlightSuggestion(next) {
    const list = $("search-suggestions");
    const count = suggestionItems.length;
    if (!list || !count) {
      return;
    }
    suggestionIndex = next < 0 ? count - 1 : next % count;
    [...list.children].forEach((child, index) => {
      const active = index === suggestionIndex;
      child.classList.toggle("active", active);
      child.setAttribute("aria-selected", String(active));
    });
    list.children[suggestionIndex]?.scrollIntoView({ block: "nearest" });
  }

  function renderSuggestions(payload) {
    const input = $("search-input");
    const list = $("search-suggestions");
    if (!input || !list || !payload) {
      return;
    }
    if (payload.requestId !== suggestionRequest) {
      return;
    }
    if (String(payload.query || "") !== input.value.trim()) {
      return;
    }
    const items = (Array.isArray(payload.items) ? payload.items : [])
      .map(item => ({
        title: String(item?.title || ""),
        url: safeLinkHref(item?.url),
      }))
      .filter(item => item.url)
      .slice(0, 8);
    suggestionItems = items;
    suggestionIndex = -1;
    list.replaceChildren(
      ...items.map((item, index) => {
        const option = document.createElement("button");
        option.type = "button";
        option.className = "suggestion";
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", "false");
        const title = document.createElement("span");
        title.className = "suggestion-title";
        title.textContent = item.title || item.url;
        const host = document.createElement("span");
        host.className = "suggestion-host";
        host.textContent = hostOf(item.url);
        option.append(title, host);
        option.addEventListener("pointerdown", event => event.preventDefault());
        option.addEventListener("click", () => chooseSuggestion(index));
        return option;
      })
    );
    list.hidden = !items.length;
    input.setAttribute("aria-expanded", String(!!items.length));
  }

  // ---- widget layout -----------------------------------------------------

  function widgetNode(id) {
    return document.querySelector(`[data-widget="${id}"]`);
  }

  function statsConfig() {
    return data.stats_config || {};
  }

  function newsSettings() {
    return data.news?.settings || {};
  }

  function layoutWidgets() {
    return layout.widgets;
  }

  function widgetHasContent(id) {
    switch (id) {
      case "search":
        return data.widgets?.search !== false;
      case "clock":
        return data.widgets?.clock !== false;
      case "quick_links":
        return !!$("quick-links")?.childElementCount;
      case "recent":
        return data.widgets?.recent_pages !== false;
      case "frequent":
        return !!$("frequent")?.childElementCount;
      case "saved_groups":
        return !!data.saved_groups?.length;
      case "notes":
        return true;
      case "stats":
        return statsConfig().show !== false;
      case "gaming":
        return !!data.gaming;
      case "performance":
        return !!data.performance;
      case "dashboard":
        return true;
      case "news":
        return (
          !!newsSettings().enabled && !!(newsSettings().sources || []).length
        );
      default:
        return true;
    }
  }

  function selectedNote() {
    return data.notes.find(note => note.id === selectedNoteId) || null;
  }

  function renderNotes() {
    const list = $("notes-list");
    const search = $("notes-search").value.trim().toLocaleLowerCase();
    const notes = [...data.notes].sort(
      (a, b) => Number(b.pinned) - Number(a.pinned)
    );
    const visible = notes.filter(note =>
      `${note.title}\n${note.body}`.toLocaleLowerCase().includes(search)
    );
    list.replaceChildren();
    for (const note of visible) {
      const item = document.createElement("button");
      item.className = "note-card";
      item.type = "button";
      item.setAttribute("aria-pressed", String(note.id === selectedNoteId));
      const title = document.createElement("span");
      title.className = "note-card-title";
      title.textContent = `${note.pinned ? "Pinned · " : ""}${note.title || "Untitled note"}`;
      const preview = document.createElement("span");
      preview.className = "note-card-preview";
      preview.textContent =
        note.body.replace(/\s+/g, " ").trim() || "Empty note";
      item.append(title, preview);
      item.addEventListener("click", () => {
        selectedNoteId = note.id;
        renderNotes();
      });
      const row = document.createElement("div");
      row.setAttribute("role", "listitem");
      row.append(item);
      list.append(row);
    }

    const current = selectedNote();
    $("notes-empty").hidden = visible.length !== 0;
    $("notes-empty").textContent =
      notes.length && search
        ? "No matching notes."
        : "No notes yet. Create a note to keep a thought nearby.";
    $("note-editor").hidden = !current;
    $("notes-private-hint").hidden = !data.private;
    $("note-undo").hidden = !deletedNote;
    if (current) {
      if ($("note-title").value !== current.title) {
        $("note-title").value = current.title;
      }
      if ($("note-body").value !== current.body) {
        $("note-body").value = current.body;
      }
      $("note-pin").textContent = current.pinned ? "Unpin" : "Pin";
      $("note-pin").setAttribute("aria-pressed", String(current.pinned));
    }
  }

  function renderSavedGroups() {
    const list = $("saved-groups");
    const groups = Array.isArray(data.saved_groups) ? data.saved_groups : [];
    list.replaceChildren();
    for (const group of groups) {
      const button = document.createElement("button");
      button.className = "link saved-group-card";
      button.type = "button";
      button.setAttribute(
        "aria-label",
        `Open saved group ${group.name}, ${group.tab_count} tabs`
      );
      const name = document.createElement("span");
      name.className = "link-title";
      name.textContent = group.name;
      const count = document.createElement("span");
      count.className = "link-host";
      const tabCount = Number.isSafeInteger(group.tab_count)
        ? Math.max(0, group.tab_count)
        : 0;
      count.textContent = `${tabCount} ${tabCount === 1 ? "tab" : "tabs"}`;
      const text = document.createElement("span");
      text.className = "link-text";
      text.append(name, count);
      button.append(text);
      button.addEventListener("click", () =>
        send({ type: "restore_saved_group", id: group.id })
      );
      list.append(button);
    }
    $("saved-groups-empty").hidden = groups.length !== 0;
  }

  function persistNotes() {
    clearTimeout(notesSaveTimer);
    notesSaveTimer = setTimeout(() => {
      send({ type: "save_notes", notes: data.notes });
      $("notes-status").textContent = data.private
        ? "Saved for this private session."
        : "Saved locally in this profile.";
    }, 250);
  }

  function createNote() {
    if (data.notes.length >= 32) {
      $("notes-status").textContent =
        "The maximum of 32 notes has been reached.";
      return;
    }
    const note = {
      id: crypto.randomUUID(),
      title: "Untitled note",
      body: "",
      pinned: false,
    };
    data.notes.unshift(note);
    selectedNoteId = note.id;
    $("notes-status").textContent = "";
    renderNotes();
    persistNotes();
    $("note-title").focus();
    $("note-title").select();
  }

  function updateSelectedNote(field, value) {
    if (!selectedNote()) {
      return;
    }
    data.notes = data.notes.map(note =>
      note.id === selectedNoteId ? { ...note, [field]: value } : note
    );
    renderNotes();
    persistNotes();
  }

  function deleteSelectedNote() {
    const index = data.notes.findIndex(note => note.id === selectedNoteId);
    if (index < 0) {
      return;
    }
    deletedNote = { index, note: data.notes[index] };
    data.notes.splice(index, 1);
    selectedNoteId = data.notes[0]?.id || null;
    clearTimeout(undoDeleteTimer);
    undoDeleteTimer = setTimeout(() => {
      deletedNote = null;
      $("note-undo").hidden = true;
    }, 5000);
    $("notes-status").textContent = "Note deleted. Undo is available briefly.";
    renderNotes();
    persistNotes();
  }

  function undoDeleteNote() {
    if (!deletedNote || data.notes.length >= 32) {
      return;
    }
    data.notes.splice(deletedNote.index, 0, deletedNote.note);
    selectedNoteId = deletedNote.note.id;
    deletedNote = null;
    clearTimeout(undoDeleteTimer);
    $("notes-status").textContent = "Note restored.";
    renderNotes();
    persistNotes();
  }

  async function copySelectedNote() {
    const note = selectedNote();
    if (!note) {
      return;
    }
    try {
      await navigator.clipboard.writeText(
        note.title ? `# ${note.title}\n\n${note.body}` : note.body
      );
      $("notes-status").textContent = "Copied to clipboard.";
    } catch {
      $("notes-status").textContent = "Clipboard access is unavailable.";
    }
  }

  function exportSelectedNote() {
    const note = selectedNote();
    if (!note) {
      return;
    }
    const markdown = note.title
      ? `# ${note.title}\n\n${note.body}\n`
      : `${note.body}\n`;
    const blob = new Blob([markdown], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${(note.title || "nova-note")
      .replace(/[\\/:*?"<>|]/g, "_")
      .slice(0, 80)}.md`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function applyLayout() {
    const widgets = layoutWidgets();
    widgets.forEach((widget, index) => {
      const node = widgetNode(widget.id);
      if (!node) {
        return;
      }
      const visible = widget.visible && widgetHasContent(widget.id);
      node.hidden = !visible;
      node.classList.toggle("widget-hidden", !visible);
      node.style.order = String(index * 10);
      node.style.gridColumn = `${widget.column + 1} / span ${widget.span}`;
      node.style.minHeight = widget.height ? `${widget.height}px` : "";
      node.dataset.widgetOrder = String(index);
      node.dataset.widgetSpan = String(widget.span);
      node.dataset.widgetHeight = String(widget.height);
    });
    const hero = widgetNode("hero");
    if (hero) {
      hero.style.order = "-10";
    }
    const foot = widgetNode("foot");
    if (foot) {
      foot.style.order = "10000";
    }
    document.documentElement.dataset.homeLayout = custom.isDefaultLayout(layout)
      ? "default"
      : "custom";
    const searchAt = widgets.findIndex(widget => widget.id === "search");
    const statsAt = widgets.findIndex(widget => widget.id === "stats");
    document.documentElement.dataset.searchStats =
      searchAt >= 0 && statsAt >= 0 && Math.abs(searchAt - statsAt) === 1
        ? "adjacent"
        : "separated";
    const shownIds = widgets
      .filter(widget => widget.visible && widgetHasContent(widget.id))
      .map(widget => widget.id);
    document.documentElement.dataset.statsAnchor = custom.statsAnchored(
      layout,
      shownIds
    )
      ? "bottom"
      : "none";
    document.documentElement.toggleAttribute(
      "data-stats-beside-notes",
      custom.statsBesideNotes(
        layout,
        shownIds,
        window.innerWidth / (Number(data.ui_scale) || 1)
      )
    );
  }
  window.addEventListener("resize", applyLayout);

  function persistLayout() {
    clearTimeout(layoutTimer);
    layoutTimer = setTimeout(() => {
      send({ type: "save_home_layout", layout });
    }, 350);
  }

  function updateLayout(mutator, persist = true) {
    layout = mutator(layout);
    applyLayout();
    renderCustomizeWidgets();
    if (persist) {
      persistLayout();
    }
  }

  function widgetLabel(id) {
    return tt(WIDGET_LABELS[id] || id);
  }

  function unavailableWidgetReason(id) {
    if (id === "gaming" && !data.gaming) {
      return tt("Unavailable: no data source");
    }
    if (id === "news" && !newsSettings().enabled) {
      return tt("Unavailable: no news source");
    }
    if (id === "dashboard" && !data.stats && !data.performance) {
      return tt("Unavailable: no data source");
    }
    return "";
  }

  function renderCustomizeWidgets() {
    const box = $("customize-widgets");
    if (!box) {
      return;
    }
    box.replaceChildren();
    layoutWidgets().forEach((widget, index) => {
      const row = document.createElement("div");
      row.className = "customize-widget";
      row.dataset.id = widget.id;

      const name = document.createElement("span");
      name.className = "customize-widget-name";
      name.textContent = widgetLabel(widget.id);

      const visible = document.createElement("label");
      visible.className = "customize-check";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = widget.visible;
      checkbox.setAttribute(
        "aria-label",
        tt("Show {name}", { name: widgetLabel(widget.id) })
      );
      checkbox.addEventListener("change", () => {
        updateLayout(current =>
          custom.setWidgetVisible(current, widget.id, checkbox.checked)
        );
      });
      visible.append(checkbox, document.createTextNode("Show"));

      const up = document.createElement("button");
      up.type = "button";
      up.className = "dash-btn small";
      up.textContent = "↑";
      up.disabled = index === 0;
      up.setAttribute(
        "aria-label",
        tt("Move {name} up", { name: widgetLabel(widget.id) })
      );
      up.addEventListener("click", () =>
        updateLayout(current =>
          custom.moveWidget(current, widget.id, index - 1)
        )
      );

      const down = document.createElement("button");
      down.type = "button";
      down.className = "dash-btn small";
      down.textContent = "↓";
      down.disabled = index === layoutWidgets().length - 1;
      down.setAttribute(
        "aria-label",
        tt("Move {name} down", { name: widgetLabel(widget.id) })
      );
      down.addEventListener("click", () =>
        updateLayout(current =>
          custom.moveWidget(current, widget.id, index + 1)
        )
      );

      const width = document.createElement("select");
      width.setAttribute(
        "aria-label",
        tt("{name} width", { name: widgetLabel(widget.id) })
      );
      for (const span of [1, 2, 3]) {
        const option = document.createElement("option");
        option.value = String(span);
        option.textContent = tt("{count} columns", { count: span });
        option.selected = widget.span === span;
        width.append(option);
      }
      width.addEventListener("change", () => {
        updateLayout(current =>
          custom.resizeWidget(
            current,
            widget.id,
            Number(width.value),
            widget.height
          )
        );
      });

      const height = document.createElement("input");
      height.type = "number";
      height.min = "0";
      height.max = "800";
      height.step = "20";
      height.value = String(widget.height);
      height.className = "customize-height";
      height.setAttribute(
        "aria-label",
        tt("{name} minimum height in pixels", { name: widgetLabel(widget.id) })
      );
      height.addEventListener("change", () => {
        updateLayout(current =>
          custom.resizeWidget(
            current,
            widget.id,
            widget.span,
            Number(height.value)
          )
        );
      });

      row.append(name, visible, up, down, width, height);
      const unavailable = unavailableWidgetReason(widget.id);
      if (unavailable) {
        const hint = document.createElement("span");
        hint.className = "customize-hint";
        hint.textContent = unavailable;
        row.append(hint);
      }
      box.append(row);
    });
  }

  function enhanceWidgets() {
    for (const id of custom.WIDGET_IDS) {
      const node = widgetNode(id);
      if (!node || node.dataset.enhanced === "true") {
        continue;
      }
      node.dataset.enhanced = "true";

      const tools = document.createElement("div");
      tools.className = "widget-tools";

      const handle = document.createElement("button");
      handle.type = "button";
      handle.className = "widget-handle";
      handle.draggable = true;
      handle.textContent = "⋮⋮";
      handle.setAttribute("aria-label", `Move ${widgetLabel(id)} widget`);
      handle.addEventListener("dragstart", event => {
        draggedWidget = id;
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = "move";
          try {
            event.dataTransfer.setData("text/plain", id);
          } catch {
            // optional
          }
        }
        node.classList.add("dragging");
      });
      handle.addEventListener("dragend", () => {
        draggedWidget = null;
        node.classList.remove("dragging");
        document
          .querySelectorAll(".drop-target")
          .forEach(el => el.classList.remove("drop-target"));
      });
      handle.addEventListener("keydown", event => {
        if (!event.altKey) {
          return;
        }
        const index = layoutWidgets().findIndex(widget => widget.id === id);
        if (event.key === "ArrowUp" && index > 0) {
          event.preventDefault();
          updateLayout(current => custom.moveWidget(current, id, index - 1));
        } else if (
          event.key === "ArrowDown" &&
          index < layoutWidgets().length - 1
        ) {
          event.preventDefault();
          updateLayout(current => custom.moveWidget(current, id, index + 1));
        }
      });

      const hide = document.createElement("button");
      hide.type = "button";
      hide.className = "widget-hide";
      hide.textContent = "×";
      hide.setAttribute("aria-label", `Hide ${widgetLabel(id)} widget`);
      hide.addEventListener("click", () => {
        updateLayout(current => custom.setWidgetVisible(current, id, false));
      });

      const grip = document.createElement("button");
      grip.type = "button";
      grip.className = "widget-grip";
      grip.setAttribute("aria-label", `${widgetLabel(id)} size`);
      grip.addEventListener("keydown", event => {
        const widget = layoutWidgets().find(entry => entry.id === id);
        if (!widget) {
          return;
        }
        let span = widget.span;
        let height = widget.height;
        if (event.key === "ArrowLeft") {
          span -= 1;
        } else if (event.key === "ArrowRight") {
          span += 1;
        } else if (event.key === "ArrowUp") {
          height = Math.max(0, height - 40);
        } else if (event.key === "ArrowDown") {
          height = Math.min(800, height + 40);
        } else {
          return;
        }
        event.preventDefault();
        updateLayout(current => custom.resizeWidget(current, id, span, height));
      });
      grip.addEventListener("pointerdown", event => {
        if (event.button !== 0) {
          return;
        }
        event.preventDefault();
        grip.setPointerCapture(event.pointerId);
        const startX = event.clientX;
        const startY = event.clientY;
        const widget = layoutWidgets().find(entry => entry.id === id);
        if (!widget) {
          return;
        }
        const startSpan = widget.span;
        const startHeight = widget.height;
        const columnWidth = Math.max(120, ($("home").clientWidth || 720) / 3);
        const onMove = moveEvent => {
          const span =
            startSpan + Math.round((moveEvent.clientX - startX) / columnWidth);
          const height = startHeight + Math.round(moveEvent.clientY - startY);
          updateLayout(
            current => custom.resizeWidget(current, id, span, height),
            false
          );
        };
        const onUp = () => {
          grip.removeEventListener("pointermove", onMove);
          grip.removeEventListener("pointerup", onUp);
          grip.removeEventListener("pointercancel", onUp);
          persistLayout();
        };
        grip.addEventListener("pointermove", onMove);
        grip.addEventListener("pointerup", onUp);
        grip.addEventListener("pointercancel", onUp);
      });

      tools.append(handle, hide, grip);
      node.append(tools);
    }

    const home = $("home");
    if (home && home.dataset.dropReady !== "true") {
      home.dataset.dropReady = "true";
      home.addEventListener("dragover", event => {
        if (!draggedWidget) {
          return;
        }
        event.preventDefault();
        const target = event.target.closest("[data-widget]");
        document
          .querySelectorAll(".drop-target")
          .forEach(el => el.classList.remove("drop-target"));
        if (
          target &&
          target.dataset.widget !== draggedWidget &&
          custom.WIDGET_IDS.includes(target.dataset.widget)
        ) {
          target.classList.add("drop-target");
        }
      });
      home.addEventListener("drop", event => {
        if (!draggedWidget) {
          return;
        }
        event.preventDefault();
        const target = event.target.closest("[data-widget]");
        const widgets = layoutWidgets();
        const to = target
          ? widgets.findIndex(widget => widget.id === target.dataset.widget)
          : widgets.length - 1;
        if (to >= 0) {
          updateLayout(current =>
            custom.moveWidget(current, draggedWidget, to)
          );
        }
        draggedWidget = null;
      });
    }
  }

  // ---- theme, background and language ----

  const themeCore = () => window.NovaTheme;

  function novaThemeConfig() {
    const config = data.theme_config;
    return config && typeof config === "object" ? config : {};
  }

  function isPrivateWindow() {
    return (
      document.documentElement.dataset.private === "true" || !!data.private
    );
  }

  function resolvedTheme() {
    const themes = themeCore();
    const config = novaThemeConfig();
    if (themes && config.mode) {
      return themes.resolveColorMode(config.mode, !systemLight.matches);
    }
    if (data.theme === "dark" || data.theme === "light") {
      return data.theme;
    }
    return systemLight.matches ? "light" : "dark";
  }

  function applyTheme() {
    const root = document.documentElement;
    const mode = isPrivateWindow() ? "dark" : resolvedTheme();
    root.dataset.theme = mode;
    root.dataset.novaTheme = mode;
  }

  function applyNovaTheme() {
    const themes = themeCore();
    if (!themes) {
      return;
    }
    const root = document.documentElement;
    const config = novaThemeConfig();
    const isPrivate = isPrivateWindow();
    const resolved = themes.resolveTheme({
      mode: config.mode,
      accent: config.accent || data.accent,
      motion: config.motion,
      gaming: config.gaming,
      everyday: config.everyday,
      community: config.community,
      gamingActive: !!data.gaming?.active,
      systemDark: !systemLight.matches,
      osReducedMotion: reducedMotion.matches,
      private: isPrivate,
    });
    root.dataset.novaMotion = resolved.motion;
    if (resolved.variant) {
      root.dataset.novaVariant = resolved.variant;
    } else {
      delete root.dataset.novaVariant;
    }
    if (isPrivate) {
      delete root.dataset.novaThemeApplied;
      for (const name of themes.CSS_VARIABLE_NAMES) {
        root.style.removeProperty(name);
      }
      return;
    }
    root.dataset.novaThemeApplied = "true";
    for (const [name, value] of Object.entries(resolved.cssVars)) {
      root.style.setProperty(name, value);
    }
  }

  function applyThemeDefinition() {
    const root = document.documentElement;
    const themed = !data.private;
    const vars = themed ? custom.themeVars(data.theme_definition) : {};
    const palette =
      themed && data.theme_palette && typeof data.theme_palette === "object"
        ? data.theme_palette
        : null;
    if (palette) {
      const hex = value =>
        /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(String(value || ""))
          ? value
          : "";
      if (hex(palette.text)) {
        vars["--text"] = palette.text;
      }
      if (hex(palette.muted)) {
        vars["--muted"] = palette.muted;
      }
      if (hex(palette.dim)) {
        vars["--dim"] = palette.dim;
      }
      if (hex(palette.on_accent)) {
        vars["--on-accent"] = palette.on_accent;
      }
      if (
        typeof palette.atmosphere === "string" &&
        /^[a-zA-Z0-9(),.%\s-]{0,600}$/.test(palette.atmosphere)
      ) {
        vars["--theme-atmosphere"] = palette.atmosphere;
      }
    }
    // A user accent is applied through the same variable set as a theme, so
    // the existing theme styles pick it up without a second code path.
    if (!isPrivateWindow() && custom.validColor(data.accent)) {
      vars["--accent"] = String(data.accent);
    }
    for (const name of [
      "--accent",
      "--bg",
      "--panel",
      "--theme-toolbar",
      "--theme-font",
      "--theme-font-scale",
      "--text",
      "--muted",
      "--dim",
      "--on-accent",
      "--theme-atmosphere",
    ]) {
      if (vars[name]) {
        root.style.setProperty(name, vars[name]);
      } else {
        root.style.removeProperty(name);
      }
    }
    root.classList.toggle("community-theme", !!Object.keys(vars).length);
    root.classList.toggle("theme-light", !!palette && palette.light === true);
  }

  function applyCompact() {
    const compact = data.compact || {};
    const root = document.documentElement;
    root.classList.toggle("compact", !!compact.enabled);
    const metrics = custom.compactMetrics(compact, {
      toolbarHeight: 44,
      tabHeight: 36,
    });
    root.style.setProperty(
      "--compact-toolbar-height",
      `${metrics.toolbarHeight}px`
    );
    root.style.setProperty("--compact-tab-height", `${metrics.tabHeight}px`);
    root.style.setProperty("--compact-spacing", `${metrics.spacing}%`);
  }

  function safeBackground(value) {
    const text = String(value || "").trim();
    if (!text) {
      return "";
    }
    if (
      !/^(#[0-9a-zA-Z]+|(linear|radial|conic)-gradient\([0-9a-zA-Z#(),.% +\/'-]*\))$/.test(
        text
      )
    ) {
      return "";
    }
    if (/url|expression|javascript|var\(/i.test(text)) {
      return "";
    }
    return text;
  }

  function applyBackground() {
    const value = safeBackground(data.background);
    document.body.classList.toggle("custom-bg", !!value);
    if (value) {
      document.body.style.setProperty("--custom-bg", value);
    } else {
      document.body.style.removeProperty("--custom-bg");
    }
  }

  // ---- wallpaper ---------------------------------------------------------

  function wallpaperSettings() {
    return data.wallpaper || {};
  }

  // The shell served its local wallpaper from a privileged endpoint. Here only
  // local data URLs are accepted, so the page never fetches a remote resource.
  function safeWallpaperSource(value) {
    const text = String(value || "");
    return /^data:(image|video)\/[a-zA-Z0-9.+-]+[;,]/.test(text) ? text : "";
  }

  function wallpaperContext() {
    return {
      home_visible: document.visibilityState !== "hidden",
      gaming_mode: !!data.gaming?.active,
      battery_saver: !!data.battery_saver,
      reduced_motion: reducedMotion.matches,
      user_paused: wallpaperUserPaused,
    };
  }

  function wallpaperElement() {
    return $("wallpaper");
  }

  function applyWallpaper() {
    const wallpaper = wallpaperSettings();
    const layer = wallpaperElement();
    const video = $("wallpaper-video");
    const image = $("wallpaper-image");
    const controls = $("wallpaper-controls");
    renderWallpaperFile();
    if (!layer || !video || !image) {
      return;
    }
    const source = safeWallpaperSource(wallpaper.source);
    const enabled =
      !!wallpaper.enabled &&
      !!wallpaper.kind &&
      wallpaper.kind !== "none" &&
      !!source;
    layer.hidden = !enabled;
    if (controls) {
      controls.hidden = !enabled;
    }
    document.body.classList.toggle("has-wallpaper", enabled);
    if (!enabled) {
      video.pause();
      video.removeAttribute("src");
      video.hidden = true;
      image.hidden = true;
      image.removeAttribute("src");
      return;
    }
    const style = custom.wallpaperStyle(wallpaper);
    layer.style.filter = style.filter;
    layer.style.opacity = style.opacity;
    const isVideo = wallpaper.kind === "video";
    video.hidden = !isVideo;
    image.hidden = isVideo;
    if (isVideo) {
      if (video.getAttribute("src") !== source) {
        video.setAttribute("src", source);
      }
      video.loop = wallpaper.loop_playback !== false;
      video.muted = true;
      let preload = "metadata";
      if (wallpaper.quality === "low") {
        preload = "none";
      } else if (wallpaper.quality === "high") {
        preload = "auto";
      }
      video.preload = preload;
      video.disablePictureInPicture = true;
    } else {
      if (image.getAttribute("src") !== source) {
        image.setAttribute("src", source);
      }
      image.decoding = "async";
    }
    const customizeWallpaper = $("customize-wallpaper");
    if (customizeWallpaper) {
      customizeWallpaper.hidden = false;
    }
    $("wallpaper-brightness").value = String(wallpaper.brightness ?? 70);
    $("wallpaper-blur").value = String(wallpaper.blur ?? 0);
    $("wallpaper-brightness-value").textContent =
      `${wallpaper.brightness ?? 70}%`;
    $("wallpaper-blur-value").textContent = `${wallpaper.blur ?? 0} px`;
    syncWallpaperPlayback();
  }

  function renderWallpaperFile() {
    const wallpaper = wallpaperSettings();
    const input = $("wallpaper-file");
    if (input) {
      input.value = String(wallpaper.file || "");
    }
    const status = $("wallpaper-file-status");
    if (status) {
      status.textContent = wallpaper.source
        ? tt("Showing {path}", { path: wallpaper.file || "" })
        : tt("No wallpaper image is set. Choose a local image file.");
    }
  }

  function syncWallpaperPlayback() {
    const wallpaper = wallpaperSettings();
    const video = $("wallpaper-video");
    const policy = custom.wallpaperPolicy(wallpaper, wallpaperContext());
    const labels = {
      disabled: tt("No wallpaper"),
      user_paused: tt("Paused by you"),
      autoplay_off: tt("Autoplay is off"),
      hidden: tt("Paused while Home is hidden"),
      gaming: tt("Paused in Gaming Mode"),
      battery_saver: tt("Paused by battery saver"),
      reduced_motion: tt("Paused for reduced motion"),
    };
    const label = policy.reasons.length
      ? policy.reasons.map(reason => labels[reason] || reason).join(" · ")
      : tt("Playing");
    const status = $("wallpaper-status");
    if (status) {
      status.textContent = label;
    }
    const reasons = $("wallpaper-reasons");
    if (reasons) {
      reasons.textContent = label;
    }
    for (const id of ["wallpaper-toggle", "wallpaper-play"]) {
      const button = $(id);
      if (!button) {
        continue;
      }
      button.setAttribute("aria-pressed", String(!policy.play));
      button.textContent = policy.play
        ? tt("Pause wallpaper")
        : tt("Play wallpaper");
      button.setAttribute(
        "aria-label",
        policy.play ? tt("Pause wallpaper") : tt("Play wallpaper")
      );
    }
    if (!video || video.hidden) {
      return;
    }
    if (policy.play) {
      const attempt = video.play();
      if (attempt && typeof attempt.catch === "function") {
        attempt.catch(() => {
          // engine autoplay policy
        });
      }
    } else {
      video.pause();
    }
  }

  function toggleWallpaperPlayback() {
    wallpaperUserPaused = !wallpaperUserPaused;
    syncWallpaperPlayback();
  }

  function saveWallpaperView() {
    clearTimeout(wallpaperTimer);
    const brightness = Math.round(
      Number($("wallpaper-brightness")?.value ?? 70)
    );
    const blur = Math.round(Number($("wallpaper-blur")?.value ?? 0));
    wallpaperTimer = setTimeout(() => {
      send({ type: "save_wallpaper_view", brightness, blur });
    }, 400);
  }

  function applyFocus() {
    const focus = data.focus || {};
    const root = document.documentElement;
    root.classList.toggle("nova-focus", !!focus.active);
    root.classList.toggle(
      "focus-pause-wallpaper",
      !!focus.active && !!focus.pause_wallpaper
    );
    syncWallpaperPlayback();
  }

  function setText(id, text) {
    const el = $(id);
    if (el) {
      el.textContent = text;
    }
  }

  function applyImportOnboarding() {
    const section = $("import-onboarding");
    if (!section) {
      return;
    }
    const privateWindow = document.documentElement.dataset.private === "true";
    section.hidden =
      !(data.import_onboarding && data.import_onboarding.show) || privateWindow;
    document.documentElement.dataset.importOnboarding = section.hidden
      ? "hidden"
      : "visible";
  }

  function applyStrings() {
    setText("stats-title", core.t(locale, "statistics"));
    setText(
      "stats-scope",
      data.stats?.private
        ? core.t(locale, "privateSession")
        : core.t(locale, "today")
    );
    setText("label-blocked", core.t(locale, "blocked"));
    setText("label-hidden", core.t(locale, "hidden"));
    setText("label-cookies", core.t(locale, "cookies"));
    setText("stats-empty", core.t(locale, "noData"));
    setText("dash-title", core.t(locale, "dashboardTitle"));
    setText("dash-sub", core.t(locale, "managedInSettings"));
    setText("dash-total-label", core.t(locale, "blocked"));
    setText("dash-graph-title", core.t(locale, "dailyActivity"));
    setText("dash-reset", core.t(locale, "reset"));
    setText("dash-confirm-text", core.t(locale, "resetQuestion"));
    setText("dash-reset-cancel", core.t(locale, "cancel"));
    setText("dash-reset-confirm", core.t(locale, "confirmReset"));
    const close = $("dash-close");
    if (close) {
      close.setAttribute("aria-label", core.t(locale, "close"));
    }
    const rangeKeys = {
      today: "rangeToday",
      7: "range7",
      30: "range30",
      all: "rangeAll",
    };
    for (const button of document.querySelectorAll(
      ".dash-ranges [data-range]"
    )) {
      button.textContent = core.t(
        locale,
        rangeKeys[button.dataset.range] || "rangeToday"
      );
    }
    const stripLabels = document.querySelectorAll(
      ".dash-strip .dash-cell .dash-cell-label"
    );
    if (stripLabels.length >= 2) {
      stripLabels[0].textContent = core.t(locale, "elementsHidden");
      stripLabels[1].textContent = core.t(locale, "cookieNotices");
    }
  }

  // ---- statistics widget ----

  function metricEnabled(name) {
    return statsConfig()[`show_${name}`] !== false;
  }

  function applyStatsConfig() {
    const config = statsConfig();
    const widget = $("stats-widget");
    if (widget) {
      widget.dataset.layout =
        config.layout === "compact" ? "compact" : "expanded";
    }
    for (const name of ["blocked", "hidden", "cookies"]) {
      const tile = document.querySelector(`.stat[data-metric="${name}"]`);
      if (tile) {
        tile.hidden = !metricEnabled(name);
      }
    }
  }

  function setCounter(id, target, animate) {
    const el = $(id);
    if (!el) {
      return;
    }
    const value = Math.max(0, Number(target) || 0);
    const from = counterValues.get(id) ?? 0;
    counterValues.set(id, value);
    const config = statsConfig();
    if (
      !animate ||
      from === value ||
      value < from ||
      !core.shouldAnimate(config.animate !== false, reducedMotion.matches)
    ) {
      el.textContent = core.formatCount(value, locale);
      el.title = el.textContent;
      return;
    }
    const started = performance.now();
    const duration = 480;
    const step = now => {
      const progress = Math.min(1, (now - started) / duration);
      el.textContent = core.formatCount(
        core.countUpValue(from, value, progress),
        locale
      );
      el.title = core.formatCount(value, locale);
      if (progress < 1) {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  }

  function renderStats(animate) {
    const snapshot = data.stats || {};
    const unavailable = !data.stats || snapshot.available === false;
    const today = snapshot.today || {};
    setCounter("stat-blocked", unavailable ? 0 : today.network, animate);
    setCounter("stat-hidden", unavailable ? 0 : today.cosmetic, animate);
    setCounter("stat-cookies", unavailable ? 0 : today.cookies, animate);
    const scope = $("stats-scope");
    if (scope) {
      let scopeText = core.t(locale, "today");
      if (unavailable) {
        scopeText = core.t(locale, "unavailable");
      } else if (snapshot.private) {
        scopeText = core.t(locale, "privateSession");
      } else if (snapshot.collecting === false) {
        scopeText = core.t(locale, "collectionOff");
      }
      scope.textContent = scopeText;
    }

    const attr = unavailable ? null : core.attribution(today);
    const note = $("note-blocked");
    if (note) {
      note.textContent = attr
        ? `${core.t(locale, "ads")} ${core.formatCount(attr.ads, locale)} · ${core.t(locale, "trackers")} ${core.formatCount(attr.trackers, locale)}${attr.complete ? "" : ` · +${core.formatCount(attr.other, locale)}`}`
        : "";
    }
    const visibleMetrics = ["blocked", "hidden", "cookies"].filter(
      metricEnabled
    );
    const empty = $("stats-empty");
    if (empty) {
      if (!visibleMetrics.length) {
        empty.hidden = false;
        empty.textContent = core.t(locale, "chooseMetrics");
      } else if (unavailable) {
        empty.hidden = false;
        empty.textContent = core.t(locale, "unavailable");
      } else if (snapshot.collecting === false) {
        empty.hidden = false;
        empty.textContent = core.t(locale, "collectionOff");
      } else {
        empty.hidden = true;
      }
    }
  }

  // ---- gaming, performance and news widgets ----

  function unavailableNote(body, text) {
    const note = document.createElement("p");
    note.className = "info-note";
    note.textContent = text;
    body.append(note);
  }

  function infoCell(label, value) {
    const cell = document.createElement("div");
    cell.className = "info-cell";
    const name = document.createElement("span");
    name.className = "info-label";
    name.textContent = label;
    const number = document.createElement("span");
    number.className = "info-value";
    number.textContent = value;
    cell.append(number, name);
    return cell;
  }

  function renderGaming() {
    const gaming = data.gaming;
    const body = $("gaming-body");
    if (!body) {
      return;
    }
    body.replaceChildren();
    if (!gaming) {
      unavailableNote(body, tt("Gaming service is unavailable."));
      return;
    }
    let state = "Off";
    if (gaming.active) {
      if (gaming.auto_active) {
        state = `Auto Gaming Mode${gaming.auto_reason ? `: ${gaming.auto_reason}` : ""}`;
      } else if (gaming.nova_boost) {
        state = "Nova Boost";
      } else {
        state = "Gaming Mode";
      }
    }
    body.append(infoCell(tt("State"), state));
    body.append(
      infoCell(tt("Active tabs"), String(gaming.active_tabs ?? 0)),
      infoCell(tt("Sleeping tabs"), String(gaming.suspended_tabs ?? 0)),
      infoCell(tt("Protected tabs"), String(gaming.protected_tabs ?? 0))
    );
    const actions = document.createElement("div");
    actions.className = "info-actions";
    const button = (label, action, enabled) => {
      const control = document.createElement("button");
      control.type = "button";
      control.className = "dash-btn";
      control.textContent = label;
      control.disabled = !!data.private;
      control.addEventListener("click", () => send(action));
      if (enabled !== undefined) {
        control.setAttribute("aria-pressed", String(enabled));
      }
      actions.append(control);
    };
    button(
      gaming.active ? tt("Everyday Mode") : tt("Gaming Mode"),
      {
        type: "gaming_toggle",
        enabled: !gaming.active,
      },
      gaming.active
    );
    button(
      gaming.nova_boost ? tt("Disable Nova Boost") : tt("Enable Nova Boost"),
      {
        type: "boost_toggle",
        enabled: !gaming.nova_boost,
      },
      gaming.nova_boost
    );
    button(tt("Boost Now"), { type: "boost_now" });
    body.append(actions);
  }

  function renderPerformance() {
    const performance = data.performance;
    const body = $("performance-body");
    if (!body) {
      return;
    }
    body.replaceChildren();
    if (!performance) {
      unavailableNote(
        body,
        tt("Performance metrics are unavailable right now.")
      );
      return;
    }
    if (performance.process_count != null) {
      body.append(
        infoCell(tt("Browser processes"), String(performance.process_count))
      );
    }
    if (performance.working_set_mb != null) {
      body.append(
        infoCell(
          tt("Memory (process tree)"),
          `${Math.round(performance.working_set_mb)} MB`
        )
      );
    }
    if (performance.private_mb != null) {
      body.append(
        infoCell(
          tt("Private memory"),
          `${Math.round(performance.private_mb)} MB`
        )
      );
    }
    if (performance.tab_count != null) {
      body.append(infoCell(tt("Open tabs"), String(performance.tab_count)));
    }
    if (performance.blocked_today != null) {
      body.append(
        infoCell(
          tt("Blocked today"),
          core.formatCount(performance.blocked_today, locale)
        )
      );
    }
    if (!performance.complete && performance.process_count != null) {
      const note = document.createElement("p");
      note.className = "info-note";
      note.textContent = tt("Some processes could not be measured.");
      body.append(note);
    }
    if (!body.childElementCount) {
      body.append(infoCell(tt("Status"), tt("No measurements yet")));
    }
  }

  function renderDashboardWidget() {
    const body = $("dashboard-body");
    if (!body) {
      return;
    }
    body.replaceChildren();
    const dash = window.NovaDashboard;
    if (!dash) {
      return;
    }
    const entries = dash.summaryEntries({
      stats: data.stats,
      performance: data.performance,
      gaming: data.gaming,
    });
    for (const entry of entries) {
      body.append(infoCell(entry.label, entry.value));
    }
    if (!body.querySelector(".info-cell")) {
      unavailableNote(
        body,
        tt("No measurements are available for the dashboard yet.")
      );
    }
    if (data.stats?.available) {
      const open = document.createElement("button");
      open.type = "button";
      open.className = "dash-btn small dashboard-open";
      open.textContent = tt("Open Nova Dashboard");
      open.setAttribute("aria-label", tt("Open the Nova Dashboard"));
      open.addEventListener("click", () => send({ type: "open_dashboard" }));
      body.append(open);
    }
  }

  function platformLabel(id) {
    return (
      { pc: "PC", xbox: "Xbox", playstation: "PlayStation", switch: "Switch" }[
        id
      ] || id
    );
  }

  function renderNewsFilters() {
    const box = $("news-filters");
    if (!box) {
      return;
    }
    const settings = newsSettings();
    const configured = settings.platforms || [];
    if (!newsFilterInitialized) {
      for (const platform of configured) {
        newsPlatformFilter.add(platform);
      }
      newsFilterInitialized = true;
    }
    box.replaceChildren();
    for (const platform of custom.PLATFORMS) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "news-chip";
      chip.textContent = platformLabel(platform);
      chip.setAttribute(
        "aria-pressed",
        String(newsPlatformFilter.has(platform))
      );
      chip.addEventListener("click", () => {
        if (newsPlatformFilter.has(platform)) {
          newsPlatformFilter.delete(platform);
        } else {
          newsPlatformFilter.add(platform);
        }
        renderNews();
      });
      box.append(chip);
    }
  }

  function renderNews() {
    const settings = newsSettings();
    const enabled = !!settings.enabled && !!(settings.sources || []).length;
    const body = $("news-body");
    if (!body) {
      return;
    }
    renderNewsFilters();
    body.replaceChildren();
    const calendar = $("news-calendar");
    if (!enabled || data.news?.private) {
      if (calendar) {
        calendar.hidden = true;
      }
      const note = document.createElement("p");
      note.className = "news-note";
      if (data.news?.private) {
        note.textContent = tt("Gaming news is not fetched in private windows.");
      } else if (data.news) {
        note.textContent = tt(
          "Gaming news is off. Enable it in Settings → Gaming news. Nothing is requested until then."
        );
      } else {
        note.textContent = tt(
          "Gaming news is unavailable: no news source is connected in Nova yet."
        );
      }
      body.append(note);
      $("news-attribution").textContent = "";
      return;
    }
    if (calendar) {
      calendar.hidden = !settings.calendar_enabled;
    }
    const items = custom.newsVisible(data.news?.items || [], {
      ...settings,
      platforms: [...newsPlatformFilter],
    });
    if (!items.length) {
      const note = document.createElement("p");
      note.className = "news-note";
      note.textContent = tt("No stories match these filters yet.");
      body.append(note);
    }
    for (const item of items) {
      body.append(newsItemCard(item, settings));
    }
    renderBookmarks();
    renderReminders();
    const sources = (settings.sources || []).map(id => {
      const names = {
        steam: "Steam",
        xbox: "Xbox Wire",
        playstation: "PlayStation Blog",
        nintendo: "Nintendo",
      };
      return names[id] || id;
    });
    $("news-attribution").textContent = sources.length
      ? `Sources: ${sources.join(", ")}. Stories open only when you choose them; Nova fetches only from these trusted sources.`
      : "";
  }

  function newsItemCard(item, settings) {
    const card = document.createElement("article");
    card.className = "news-item";
    const head = document.createElement("div");
    head.className = "news-item-head";
    const source = document.createElement("span");
    source.className = "news-source";
    const names = {
      steam: "Steam",
      xbox: "Xbox Wire",
      playstation: "PlayStation Blog",
      nintendo: "Nintendo",
    };
    source.textContent = names[item.source] || item.source;
    const date = document.createElement("span");
    date.className = "news-date";
    date.textContent = custom.formatNewsDate(item.published_at, localeTag());
    head.append(source, date);

    const title = document.createElement("a");
    title.className = "news-title";
    const href = safeLinkHref(item.url);
    if (href) {
      title.href = href;
    }
    title.textContent = item.title;

    const actions = document.createElement("div");
    actions.className = "news-actions";
    const saved = (settings.bookmarks || []).some(
      bookmark => bookmark.id === item.id
    );
    const save = document.createElement("button");
    save.type = "button";
    save.className = "dash-btn small";
    save.textContent = saved ? tt("Saved") : tt("Save");
    save.setAttribute("aria-pressed", String(saved));
    save.addEventListener("click", () => {
      if (saved) {
        send({ type: "remove_news_bookmark", id: item.id });
      } else {
        send({ type: "save_news_bookmark", item });
      }
    });
    const remind = document.createElement("button");
    remind.type = "button";
    remind.className = "dash-btn small";
    remind.textContent = tt("Remind");
    remind.addEventListener("click", () => openReminderForm(item));
    actions.append(save, remind);

    card.append(head, title, actions);
    return card;
  }

  function openReminderForm(item) {
    const form = document.createElement("form");
    form.className = "reminder-form";
    const title = document.createElement("input");
    title.type = "text";
    title.value = item.title;
    title.maxLength = 200;
    title.setAttribute("aria-label", tt("Reminder title"));
    const date = document.createElement("input");
    date.type = "date";
    date.required = true;
    date.setAttribute("aria-label", tt("Release date"));
    const platform = document.createElement("select");
    platform.setAttribute("aria-label", tt("Platform"));
    for (const id of custom.PLATFORMS) {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = platformLabel(id);
      platform.append(option);
    }
    if ((item.platforms || []).length) {
      platform.value = item.platforms[0];
    }
    const submit = document.createElement("button");
    submit.type = "submit";
    submit.className = "dash-btn small";
    submit.textContent = tt("Add reminder");
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "dash-btn small";
    cancel.textContent = tt("Cancel");
    cancel.addEventListener("click", () => form.remove());
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (!date.value) {
        return;
      }
      send({
        type: "save_news_reminder",
        title: title.value,
        release_date: date.value,
        platform: platform.value,
      });
      form.remove();
    });
    form.append(title, date, platform, submit, cancel);
    $("news-calendar").append(form);
    date.focus();
  }

  function renderBookmarks() {
    const settings = newsSettings();
    const body = $("news-body");
    const bookmarks = settings.bookmarks || [];
    if (!bookmarks.length || !body) {
      return;
    }
    const section = document.createElement("section");
    section.className = "news-saved";
    const title = document.createElement("h3");
    title.textContent = tt("Saved");
    section.append(title);
    for (const bookmark of bookmarks) {
      const row = document.createElement("div");
      row.className = "news-saved-row";
      const link = document.createElement("a");
      const bookmarkHref = safeLinkHref(bookmark.url);
      if (bookmarkHref) {
        link.href = bookmarkHref;
      }
      link.textContent = bookmark.title || bookmark.url;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "dash-btn small";
      remove.textContent = tt("Remove");
      remove.addEventListener("click", () =>
        send({ type: "remove_news_bookmark", id: bookmark.id })
      );
      row.append(link, remove);
      section.append(row);
    }
    body.append(section);
  }

  function renderReminders() {
    const settings = newsSettings();
    const box = $("news-reminders");
    if (!box) {
      return;
    }
    box.replaceChildren();
    const reminders = [...(settings.reminders || [])].sort((a, b) =>
      String(a.release_date).localeCompare(String(b.release_date))
    );
    if (!reminders.length) {
      const empty = document.createElement("p");
      empty.className = "news-note";
      empty.textContent = tt("No release reminders yet.");
      box.append(empty);
      return;
    }
    for (const reminder of reminders) {
      const row = document.createElement("div");
      row.className = "news-saved-row";
      const text = document.createElement("span");
      text.textContent = `${reminder.title} · ${platformLabel(reminder.platform)} · ${custom.formatReleaseDate(reminder.release_date, localeTag())}`;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "dash-btn small";
      remove.textContent = tt("Remove");
      remove.addEventListener("click", () =>
        send({ type: "remove_news_reminder", id: reminder.id })
      );
      row.append(text, remove);
      box.append(row);
    }
  }

  // ---- dashboard ----

  function graphRangeDays() {
    const days = dashboardData?.history || dashboardData?.days || [];
    if (dashboardRange === "today") {
      return days.slice(-1);
    }
    if (dashboardRange === "7") {
      return days.slice(-7);
    }
    return days.slice(-30);
  }

  function rangeTotals() {
    const dashboard = dashboardData || {};
    if (dashboardRange === "all") {
      return dashboard.all_time || core.sumDays(dashboard.history || []);
    }
    if (dashboardRange === "today") {
      return dashboard.today || core.totalsFor(dashboard.days || [], "today");
    }
    return core.totalsFor(
      dashboard.history || dashboard.days || [],
      dashboardRange
    );
  }

  function breakdownRow(label, value, className) {
    const row = document.createElement("div");
    row.className = `dash-split ${className || ""}`.trim();
    const name = document.createElement("span");
    name.textContent = label;
    const count = document.createElement("strong");
    count.textContent = core.formatCount(value, locale);
    row.append(name, count);
    return row;
  }

  function renderDashboard() {
    if (!dashboardData) {
      return;
    }
    const unavailable = dashboardData.available === false;
    const totals = unavailable ? {} : rangeTotals();
    setText(
      "dash-total",
      unavailable ? "–" : core.formatCount(totals.network, locale)
    );
    setText(
      "dash-cosmetic",
      unavailable ? "–" : core.formatCount(totals.cosmetic, locale)
    );
    setText(
      "dash-cookies",
      unavailable ? "–" : core.formatCount(totals.cookies, locale)
    );

    for (const button of document.querySelectorAll(
      ".dash-ranges [data-range]"
    )) {
      const selected = button.dataset.range === dashboardRange;
      button.setAttribute("aria-selected", String(selected));
      button.classList.toggle("active", selected);
    }

    const breakdown = $("dash-breakdown");
    breakdown.replaceChildren();
    const attr = unavailable ? null : core.attribution(totals);
    if (attr) {
      breakdown.hidden = false;
      breakdown.append(breakdownRow(core.t(locale, "ads"), attr.ads));
      breakdown.append(breakdownRow(core.t(locale, "trackers"), attr.trackers));
      if (attr.other > 0) {
        breakdown.append(
          breakdownRow(core.t(locale, "other"), attr.other, "muted")
        );
      }
      const note = document.createElement("p");
      note.className = "dash-note";
      note.textContent = attr.complete
        ? core.t(locale, "attributedNote")
        : `${core.t(locale, "attributedNote")} ${core.t(locale, "partialNote", { count: core.formatCount(attr.other, locale) })}`;
      breakdown.append(note);
    } else {
      breakdown.hidden = true;
    }

    const days = graphRangeDays();
    let barLimit = 30;
    if (dashboardRange === "today") {
      barLimit = 1;
    } else if (dashboardRange === "7") {
      barLimit = 7;
    }
    const bars = core.graphBars(days, barLimit);
    const graph = $("dash-graph");
    graph.replaceChildren();
    const dateFormat = new Intl.DateTimeFormat(localeTag(), {
      dateStyle: "medium",
    });
    const parseDay = day => {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day || "");
      return match
        ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
        : null;
    };
    for (const bar of bars) {
      const el = document.createElement("span");
      el.className = "bar";
      el.style.setProperty(
        "--bar",
        String(bar.value ? Math.max(0.06, bar.ratio) : 0)
      );
      const date = parseDay(bar.day);
      const label = date ? dateFormat.format(date) : bar.day;
      el.title = `${label}: ${core.formatCount(bar.value, locale)}`;
      el.setAttribute("aria-label", el.title);
      graph.append(el);
    }
    graph.setAttribute("aria-label", core.t(locale, "dailyActivity"));
    const note = $("dash-graph-note");
    let noteText = "";
    if (!bars.length) {
      noteText = core.t(locale, "noData");
    } else if (dashboardRange === "all") {
      noteText = core.t(locale, "last30");
    }
    note.textContent = noteText;

    const source = $("dash-source");
    const parts = [
      dashboardData.private
        ? core.t(locale, "privateNote")
        : core.t(locale, "localNote"),
    ];
    if (dashboardData.collecting === false) {
      parts.push(core.t(locale, "collectionOff"));
    }
    source.textContent = parts.join(" ");
  }

  function openDashboard() {
    send({ type: "stats_dashboard" });
    if (data.stats) {
      dashboardData = { ...data.stats, history: data.stats.days || [] };
      renderDashboard();
    }
    const dialog = $("stats-dashboard");
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  }

  function closeDashboard() {
    const dialog = $("stats-dashboard");
    if (dialog && dialog.open) {
      dialog.close();
    }
    $("dash-confirm").hidden = true;
  }

  function renderUnavailableWidgets() {
    const note = $("customize-unavailable");
    if (!note) {
      return;
    }
    const missing = [];
    if (!data.gaming) {
      missing.push(tt("Gaming info"));
    }
    if (!newsSettings().enabled) {
      missing.push(tt("Gaming news"));
    }
    if (!data.stats && !data.performance) {
      missing.push(tt("Nova Dashboard"));
    }
    note.textContent = missing.length
      ? tt("Unavailable in this build (no data source): {list}.", {
          list: missing.join(", "),
        })
      : "";
  }

  // ---- shortcut editor ---------------------------------------------------

  let shortcutDraft = null;

  function setShortcutError(text) {
    const error = $("shortcut-error");
    if (!error) {
      return;
    }
    error.textContent = text || "";
    error.hidden = !text;
  }

  function effectiveShortcuts() {
    if (!Array.isArray(shortcutDraft)) {
      shortcutDraft = (
        Array.isArray(data.quick_links) ? data.quick_links : []
      ).map(item => ({
        title: String(item?.title || ""),
        url: String(item?.url || ""),
      }));
    }
    return shortcutDraft;
  }

  function renderShortcutsEditor() {
    const box = $("shortcut-editor");
    if (!box) {
      return;
    }
    const shortcuts = effectiveShortcuts();
    box.replaceChildren(
      ...shortcuts.map((shortcut, index) => {
        const row = document.createElement("div");
        row.className = "shortcut-row";

        const title = document.createElement("input");
        title.type = "text";
        title.className = "customize-input shortcut-title";
        title.maxLength = 120;
        title.value = shortcut.title;
        title.setAttribute(
          "aria-label",
          tt("Shortcut {count} title", { count: index + 1 })
        );
        title.addEventListener("input", () => {
          effectiveShortcuts()[index].title = title.value;
        });

        const url = document.createElement("input");
        url.type = "text";
        url.className = "customize-input shortcut-url";
        url.value = shortcut.url;
        url.spellcheck = false;
        url.setAttribute(
          "aria-label",
          tt("Shortcut {count} address", { count: index + 1 })
        );
        url.addEventListener("input", () => {
          effectiveShortcuts()[index].url = url.value;
          url.classList.toggle(
            "invalid",
            !!url.value.trim() && !safeLinkHref(url.value)
          );
        });

        const move = (label, delta, disabled) => {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "dash-btn small";
          button.textContent = label;
          button.disabled = disabled;
          button.addEventListener("click", () => {
            mutateShortcuts(list => {
              const target = index + delta;
              if (target < 0 || target >= list.length) {
                return;
              }
              const [entry] = list.splice(index, 1);
              list.splice(target, 0, entry);
            });
          });
          return button;
        };

        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "dash-btn small";
        remove.textContent = "×";
        remove.setAttribute(
          "aria-label",
          tt("Remove shortcut {count}", { count: index + 1 })
        );
        remove.addEventListener("click", () =>
          mutateShortcuts(list => {
            list.splice(index, 1);
          })
        );

        row.append(
          title,
          url,
          move("↑", -1, index === 0),
          move("↓", 1, index === shortcuts.length - 1),
          remove
        );
        return row;
      })
    );
    const source = $("shortcuts-source");
    if (source) {
      source.textContent = data.shortcuts_custom
        ? tt("Using your own shortcut list.")
        : tt("Using the bookmarks toolbar. Editing creates your own list.");
    }
  }

  function mutateShortcuts(mutator) {
    mutator(effectiveShortcuts());
    renderShortcutsEditor();
  }

  function applyShortcutEdits() {
    const cleaned = [];
    for (const [index, item] of effectiveShortcuts().entries()) {
      const title = String(item.title || "").trim();
      const raw = String(item.url || "").trim();
      if (!raw && !title) {
        continue;
      }
      const url = safeLinkHref(raw);
      if (!url) {
        setShortcutError(
          tt("Shortcut {count} needs an http(s) address.", {
            count: index + 1,
          })
        );
        return;
      }
      cleaned.push({ title: title || url, url });
    }
    setShortcutError("");
    shortcutDraft = cleaned;
    data.quick_links = cleaned;
    data.shortcuts_custom = true;
    send({ type: "save_shortcuts", shortcuts: cleaned });
    renderLinks();
    applyLayout();
    renderShortcutsEditor();
  }

  // ---- accent color ------------------------------------------------------

  function hexColor(value) {
    const text = String(value || "");
    if (!custom.validColor(text)) {
      return "#7955f5";
    }
    if (text.length === 4) {
      return `#${text[1]}${text[1]}${text[2]}${text[2]}${text[3]}${text[3]}`;
    }
    return text;
  }

  function syncAccentInput() {
    const input = $("accent-color");
    if (input && document.activeElement !== input) {
      input.value = hexColor(data.accent);
    }
  }

  // ---- theme controls ----------------------------------------------------

  function setThemeStatus(text, isError = false) {
    const status = $("theme-status");
    if (!status) {
      return;
    }
    status.textContent = text || "";
    status.classList.toggle("customize-error", !!isError);
  }

  function renderThemeControls() {
    const config = novaThemeConfig();
    const mode = $("theme-mode");
    if (mode) {
      mode.value = ["system", "light", "dark"].includes(config.mode)
        ? config.mode
        : "system";
    }
    const motion = $("theme-motion");
    if (motion) {
      motion.value = ["full", "reduced"].includes(config.motion)
        ? config.motion
        : "";
    }
    const exported = $("theme-export");
    if (exported) {
      exported.disabled = !config.community;
    }
  }

  async function importThemeFile(event) {
    const input = event.target;
    const file = input?.files?.[0];
    if (input) {
      input.value = "";
    }
    const themes = themeCore();
    if (!file || !themes) {
      return;
    }
    if (file.size > themes.MAX_COMMUNITY_CHARS) {
      setThemeStatus(tt("Theme file is too large."), true);
      return;
    }
    let text = "";
    try {
      text = await file.text();
    } catch {
      setThemeStatus(tt("Theme file could not be read."), true);
      return;
    }
    const result = themes.parseCommunityTheme(text);
    if (!result.ok) {
      setThemeStatus(result.errors.join(" "), true);
      return;
    }
    send({ type: "save_theme_community", json: JSON.stringify(result.theme) });
    setThemeStatus(tt('Imported theme "{name}".', { name: result.theme.name }));
  }

  function exportTheme() {
    const themes = themeCore();
    const config = novaThemeConfig();
    if (!themes || !config.community) {
      setThemeStatus(tt("Import a theme before exporting it."), true);
      return;
    }
    const result = themes.parseCommunityTheme(config.community);
    const json = result.ok ? themes.exportCommunityTheme(result.theme) : "";
    if (!json) {
      setThemeStatus(
        tt("The stored theme is not valid and cannot be exported."),
        true
      );
      return;
    }
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${result.theme.id || "nova-theme"}.json`;
    anchor.hidden = true;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
    setThemeStatus(tt('Exported theme "{name}".', { name: result.theme.name }));
  }

  function openCustomize() {
    shortcutDraft = null;
    setShortcutError("");
    renderCustomizeWidgets();
    renderShortcutsEditor();
    renderUnavailableWidgets();
    renderThemeControls();
    applyWallpaper();
    syncAccentInput();
    const dialog = $("home-customize");
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  }

  function closeCustomize() {
    const dialog = $("home-customize");
    if (dialog && dialog.open) {
      dialog.close();
    }
  }

  // ---- configuration -----------------------------------------------------

  function applyConfig(config) {
    if (!config) {
      return;
    }
    if (config.reset) {
      data = { ...api.DEFAULT_CONFIG };
      layout = custom.normalizeLayout(null);
      shortcutDraft = null;
      wallpaperUserPaused = false;
      dashboardData = null;
      closeSuggestions();
      setShortcutError("");
      $("home-reset-confirm").hidden = true;
    }
    if (config.stats_config) {
      data.stats_config = config.stats_config;
    }
    if ("stats" in config) {
      data.stats = config.stats;
    }
    if (config.theme) {
      data.theme = config.theme;
    }
    if ("theme_definition" in config) {
      data.theme_definition = config.theme_definition;
    }
    if ("theme_palette" in config) {
      data.theme_palette = config.theme_palette;
    }
    if (typeof config.background === "string") {
      data.background = config.background;
    }
    if (config.widgets) {
      data.widgets = config.widgets;
    }
    if (config.search) {
      data.search = config.search;
    }
    if (Array.isArray(config.search_engines)) {
      data.search_engines = config.search_engines;
    }
    if (Array.isArray(config.quick_links)) {
      data.quick_links = config.quick_links;
      shortcutDraft = null;
    }
    if ("shortcuts_custom" in config) {
      data.shortcuts_custom = !!config.shortcuts_custom;
    }
    if (Array.isArray(config.recent)) {
      data.recent = config.recent;
    }
    if (Array.isArray(config.frequent)) {
      data.frequent = config.frequent;
    }
    if (typeof config.accent === "string") {
      data.accent = config.accent;
    }
    if (config.theme_config && typeof config.theme_config === "object") {
      data.theme_config = config.theme_config;
      renderThemeControls();
    }
    if (config.focus) {
      data.focus = config.focus;
    }
    if (config.wallpaper) {
      data.wallpaper = config.wallpaper;
    }
    if (typeof config.battery_saver === "boolean") {
      data.battery_saver = config.battery_saver;
    }
    if (config.home_layout) {
      layout = custom.normalizeLayout(config.home_layout);
    }
    if (config.compact) {
      data.compact = config.compact;
    }
    if (config.gaming) {
      data.gaming = config.gaming;
    }
    if ("performance" in config) {
      data.performance = config.performance;
    }
    if (config.news) {
      data.news = config.news;
    }
    if ("import_onboarding" in config) {
      data.import_onboarding = config.import_onboarding;
    }
    if (Array.isArray(config.notes)) {
      data.notes = config.notes;
    }
    if (Array.isArray(config.saved_groups)) {
      data.saved_groups = config.saved_groups;
    }
    if (config.private) {
      data.private = true;
      document.documentElement.dataset.private = "true";
    }
    if (config.ui_scale) {
      data.ui_scale = config.ui_scale;
      document.documentElement.style.setProperty(
        "--ui-scale",
        String(config.ui_scale)
      );
    }
    renderLinks();
    render();
  }

  function render() {
    applyTheme();
    applyThemeDefinition();
    applyNovaTheme();
    renderSearchEngines();
    syncAccentInput();
    applyCompact();
    applyBackground();
    applyWallpaper();
    applyFocus();
    applyLayout();
    renderNotes();
    renderSavedGroups();
    applyStatsConfig();
    applyImportOnboarding();
    applyStrings();
    renderStats(false);
    renderGaming();
    renderPerformance();
    renderDashboardWidget();
    renderNews();
  }

  api.on("config", applyConfig);
  api.on("stats", snapshot => {
    data.stats = snapshot;
    document.body.classList.toggle("private-window", !!snapshot?.private);
    if (snapshot?.private) {
      document.documentElement.dataset.private = "true";
    }
    applyStrings();
    renderStats(true);
    if (dashboardData && snapshot) {
      dashboardData = { ...dashboardData, ...snapshot };
      renderDashboard();
    }
  });
  api.on("dashboard", payload => {
    dashboardData = payload || null;
    renderDashboard();
    const dialog = $("stats-dashboard");
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  });
  api.on("suggestions", renderSuggestions);

  // ---- clock and search ----

  $("search-widget").addEventListener("submit", event => {
    event.preventDefault();
    const q = $("search-input").value.trim();
    if (!q) {
      return;
    }
    let url = "";
    try {
      const u = new URL(q);
      if (u.protocol === "http:" || u.protocol === "https:") {
        url = u.href;
      }
    } catch {
      // Not an absolute URL.
    }
    if (!url) {
      const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(q);
      if (local) {
        url = `http://${q}`;
      } else if (/^[^\s]+\.[^\s]{2,}(\/.*)?$/.test(q)) {
        url = `https://${q}`;
      } else {
        const template = String(
          data.search?.template || "https://www.google.com/search?q={query}"
        );
        url = template.replace("{query}", encodeURIComponent(q));
      }
    }
    api.openUrl(url);
  });

  $("search-engine").addEventListener("change", event => {
    const id = String(event.target.value || "");
    const engine = searchEngines().find(entry => entry && entry.id === id);
    if (!engine) {
      return;
    }
    data.search = {
      id: engine.id,
      name: engine.name,
      template: engine.template,
    };
    send({ type: "save_search_engine", id });
  });

  $("search-input").addEventListener("input", () => {
    const query = $("search-input").value.trim();
    clearTimeout(suggestionTimer);
    if (query.length < 2) {
      suggestionRequest += 1;
      closeSuggestions();
      return;
    }
    suggestionTimer = setTimeout(() => {
      suggestionRequest += 1;
      send({ type: "search_suggestions", query, requestId: suggestionRequest });
    }, 150);
  });
  $("search-input").addEventListener("keydown", event => {
    if (event.key === "ArrowDown" && suggestionItems.length) {
      event.preventDefault();
      highlightSuggestion(suggestionIndex + 1);
    } else if (event.key === "ArrowUp" && suggestionItems.length) {
      event.preventDefault();
      highlightSuggestion(suggestionIndex - 1);
    } else if (event.key === "Enter" && suggestionIndex >= 0) {
      event.preventDefault();
      chooseSuggestion(suggestionIndex);
    } else if (event.key === "Escape") {
      closeSuggestions();
    }
  });
  $("search-input").addEventListener("blur", () => {
    setTimeout(closeSuggestions, 120);
  });

  $("shortcut-add").addEventListener("click", () => {
    mutateShortcuts(list => {
      if (list.length < 16) {
        list.push({ title: "", url: "" });
      }
    });
  });
  $("shortcut-apply").addEventListener("click", applyShortcutEdits);
  $("shortcut-reset").addEventListener("click", () => {
    shortcutDraft = null;
    setShortcutError("");
    send({ type: "reset_shortcuts" });
  });

  $("wallpaper-apply").addEventListener("click", () => {
    const path = String($("wallpaper-file").value || "").trim();
    if (path) {
      send({ type: "set_wallpaper_file", path });
    }
  });
  $("wallpaper-browse").addEventListener("click", () =>
    send({ type: "pick_wallpaper" })
  );
  $("wallpaper-clear").addEventListener("click", () =>
    send({ type: "clear_wallpaper" })
  );

  $("accent-color").addEventListener("change", event => {
    const color = String(event.target.value || "");
    data.accent = color;
    applyThemeDefinition();
    send({ type: "save_accent", color });
  });
  $("accent-reset").addEventListener("click", () => {
    data.accent = "";
    applyThemeDefinition();
    syncAccentInput();
    send({ type: "reset_accent" });
  });

  $("theme-mode").addEventListener("change", event => {
    send({ type: "save_theme_mode", mode: event.target.value });
  });
  $("theme-motion").addEventListener("change", event => {
    send({ type: "save_theme_motion", motion: event.target.value });
  });
  $("theme-import").addEventListener("change", importThemeFile);
  $("theme-export").addEventListener("click", exportTheme);
  $("theme-reset").addEventListener("click", () => {
    send({ type: "reset_theme" });
    setThemeStatus(tt("Theme reset to defaults."));
  });

  $("home-reset").addEventListener("click", () => {
    $("home-reset-confirm").hidden = false;
    $("home-reset-confirm-button").focus();
  });
  $("home-reset-cancel").addEventListener("click", () => {
    $("home-reset-confirm").hidden = true;
    $("home-reset").focus();
  });
  $("home-reset-confirm-button").addEventListener("click", () => {
    $("home-reset-confirm").hidden = true;
    send({ type: "reset_home" });
  });

  $("stats-open").addEventListener("click", openDashboard);
  $("dash-close").addEventListener("click", closeDashboard);
  $("stats-dashboard").addEventListener("click", event => {
    if (event.target === $("stats-dashboard")) {
      closeDashboard();
    }
  });
  for (const button of document.querySelectorAll(".dash-ranges [data-range]")) {
    button.addEventListener("click", () => {
      dashboardRange = button.dataset.range;
      renderDashboard();
    });
  }
  $("dash-reset").addEventListener("click", () => {
    $("dash-confirm").hidden = false;
    $("dash-reset-confirm").focus();
  });
  $("dash-reset-cancel").addEventListener("click", () => {
    $("dash-confirm").hidden = true;
    $("dash-reset").focus();
  });
  $("dash-reset-confirm").addEventListener("click", () => {
    $("dash-confirm").hidden = true;
    send({ type: "stats_reset" });
  });
  $("note-new").addEventListener("click", createNote);
  $("notes-search").addEventListener("input", renderNotes);
  $("note-title").addEventListener("input", event =>
    updateSelectedNote("title", event.target.value)
  );
  $("note-body").addEventListener("input", event =>
    updateSelectedNote("body", event.target.value)
  );
  $("note-pin").addEventListener("click", () => {
    const note = selectedNote();
    if (note) {
      updateSelectedNote("pinned", !note.pinned);
    }
  });
  $("note-copy").addEventListener("click", copySelectedNote);
  $("note-clear").addEventListener("click", () =>
    updateSelectedNote("body", "")
  );
  $("note-export").addEventListener("click", exportSelectedNote);
  $("note-delete").addEventListener("click", deleteSelectedNote);
  $("note-undo").addEventListener("click", undoDeleteNote);
  $("import-open").addEventListener("click", () =>
    send({ type: "import_onboarding", action: "open" })
  );
  $("import-skip").addEventListener("click", () => {
    $("import-onboarding").hidden = true;
    document.documentElement.dataset.importOnboarding = "hidden";
    send({ type: "import_onboarding", action: "skip" });
  });
  $("customize-home").addEventListener("click", openCustomize);
  $("customize-close").addEventListener("click", closeCustomize);
  $("customize-done").addEventListener("click", closeCustomize);
  $("layout-reset").addEventListener("click", () =>
    updateLayout(() => custom.resetLayout())
  );
  $("home-customize").addEventListener("click", event => {
    if (event.target === $("home-customize")) {
      closeCustomize();
    }
  });
  $("wallpaper-toggle").addEventListener("click", toggleWallpaperPlayback);
  $("wallpaper-play").addEventListener("click", toggleWallpaperPlayback);
  $("wallpaper-brightness").addEventListener("input", event => {
    $("wallpaper-brightness-value").textContent = `${event.target.value}%`;
    const layer = wallpaperElement();
    if (layer) {
      layer.style.filter = `brightness(${event.target.value}%) blur(${$("wallpaper-blur").value}px)`;
    }
    saveWallpaperView();
  });
  $("wallpaper-blur").addEventListener("input", event => {
    $("wallpaper-blur-value").textContent = `${event.target.value} px`;
    const layer = wallpaperElement();
    if (layer) {
      layer.style.filter = `brightness(${$("wallpaper-brightness").value}%) blur(${event.target.value}px)`;
    }
    saveWallpaperView();
  });
  systemLight.addEventListener("change", () => {
    applyTheme();
    applyNovaTheme();
  });
  reducedMotion.addEventListener("change", () => {
    applyNovaTheme();
    renderStats(false);
    syncWallpaperPlayback();
  });
  document.addEventListener("visibilitychange", syncWallpaperPlayback);

  // ---- initial render ----------------------------------------------------

  try {
    applyConfig(data);
    enhanceWidgets();
  } catch (error) {
    console.error("Nova Home widget initialization failed:", error);
  }
  send({ type: "ready" });
})();
