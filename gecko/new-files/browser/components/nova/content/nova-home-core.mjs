/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* eslint-disable jsdoc/require-param, no-control-regex */

/* Pure validation helpers for Nova Home. Imported by the parent actor before
 * touching Places or prefs, and by the node tests in nova-home-core.test.mjs.
 * Everything here treats its input as untrusted. */

export const MAX_SHORTCUTS = 16;
export const MAX_TITLE_LENGTH = 120;
export const MAX_URL_LENGTH = 2048;
export const MAX_QUERY_LENGTH = 100;
export const MIN_QUERY_LENGTH = 2;
export const MAX_LAYOUT_BYTES = 16384;
export const MAX_SHORTCUT_BYTES = 32768;
export const MAX_NOTES = 32;
export const MAX_NOTE_TITLE_LENGTH = 80;
export const MAX_NOTE_BODY_LENGTH = 4096;
export const MAX_NOTES_BYTES = 262144;

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const CONTROL_CHARS_GLOBAL = /[\u0000-\u001f\u007f]/g;
const MAX_SHORTCUT_CANDIDATES = MAX_SHORTCUTS * 4;

const WALLPAPER_TYPES = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  avif: "image/avif",
};

/** Escape %, _ and \ so a user query is a literal LIKE pattern. */
export function escapeLike(value) {
  return String(value ?? "").replace(/[\\%_]/g, character => `\\${character}`);
}

export function sanitizeQuery(value) {
  const text = String(value ?? "").trim();
  if (text.length < MIN_QUERY_LENGTH || text.length > MAX_QUERY_LENGTH) {
    return "";
  }
  if (CONTROL_CHARS.test(text)) {
    return "";
  }
  return text;
}

/** Absolute http(s) URL in canonical form, or "". */
export function normalizeHttpUrl(value) {
  const text = String(value ?? "").trim();
  if (!text || text.length > MAX_URL_LENGTH || CONTROL_CHARS.test(text)) {
    return "";
  }
  try {
    const url = new URL(text);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return "";
    }
    if (!url.hostname) {
      return "";
    }
    return url.href;
  } catch {
    return "";
  }
}

export function sanitizeTitle(value, fallback) {
  const text = String(value ?? "")
    .replace(CONTROL_CHARS_GLOBAL, " ")
    .trim()
    .slice(0, MAX_TITLE_LENGTH);
  return text || String(fallback ?? "");
}

export function sanitizeShortcut(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    return null;
  }
  const url = normalizeHttpUrl(entry.url);
  if (!url) {
    return null;
  }
  return { title: sanitizeTitle(entry.title, url), url };
}

/** Returns {ok, list}; ok is false when the value is not a list at all. */
export function sanitizeShortcutList(value) {
  if (!Array.isArray(value)) {
    return { ok: false, list: [] };
  }
  const list = [];
  const seen = new Set();
  for (const entry of value.slice(0, MAX_SHORTCUT_CANDIDATES)) {
    const item = sanitizeShortcut(entry);
    if (item && !seen.has(item.url)) {
      seen.add(item.url);
      list.push(item);
    }
    if (list.length >= MAX_SHORTCUTS) {
      break;
    }
  }
  if (JSON.stringify(list).length > MAX_SHORTCUT_BYTES) {
    return { ok: false, list: [] };
  }
  return { ok: true, list };
}

export function sanitizeNotes(value) {
  if (!Array.isArray(value)) {
    return { ok: false, notes: [] };
  }
  const notes = [];
  const seen = new Set();
  for (const raw of value.slice(0, MAX_NOTES * 2)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      continue;
    }
    const id = String(raw.id ?? "");
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || seen.has(id)) {
      continue;
    }
    const title = String(raw.title ?? "")
      .replace(CONTROL_CHARS_GLOBAL, " ")
      .trim()
      .slice(0, MAX_NOTE_TITLE_LENGTH);
    const body = String(raw.body ?? "")
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
      .slice(0, MAX_NOTE_BODY_LENGTH);
    seen.add(id);
    notes.push({ id, title, body, pinned: raw.pinned === true });
    if (notes.length === MAX_NOTES) {
      break;
    }
  }
  if (JSON.stringify(notes).length > MAX_NOTES_BYTES) {
    return { ok: false, notes: [] };
  }
  return { ok: true, notes };
}

/** "#rrggbb" or "", expanding the 3-digit form. */
export function normalizeAccent(value) {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(
    String(value ?? "").trim()
  );
  if (!match) {
    return "";
  }
  let hex = match[1].toLowerCase();
  if (hex.length === 3) {
    hex = [...hex].map(character => character + character).join("");
  }
  return `#${hex}`;
}

export function sanitizeSuggestion(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    return null;
  }
  const url = normalizeHttpUrl(entry.url);
  if (!url) {
    return null;
  }
  return { title: sanitizeTitle(entry.title, url), url };
}

export function sanitizeRequestId(value) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 && number <= 0xffffffff
    ? number
    : null;
}

export function sanitizeWallpaperView(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const brightness = Number(value.brightness);
  const blurRadius = Number(value.blur);
  if (!Number.isFinite(brightness) || brightness < 20 || brightness > 100) {
    return null;
  }
  if (!Number.isFinite(blurRadius) || blurRadius < 0 || blurRadius > 40) {
    return null;
  }
  return {
    brightness: Math.round(brightness),
    blur: Math.round(blurRadius),
  };
}

export function wallpaperMime(path) {
  const match = /\.([a-z0-9]+)$/i.exec(String(path ?? "").trim());
  if (!match) {
    return "";
  }
  return WALLPAPER_TYPES[match[1].toLowerCase()] || "";
}

export function sanitizeWallpaperPath(value) {
  const text = String(value ?? "").trim();
  if (!text || text.length > 1000 || CONTROL_CHARS.test(text)) {
    return "";
  }
  if (!wallpaperMime(text)) {
    return "";
  }
  if (!/^([a-zA-Z]:[\\/]|\\\\|\/)/.test(text)) {
    return "";
  }
  return text;
}

const BASE64 =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Standard base64 for a byte array, chunked so large images stay linear. */
export function base64Encode(bytes) {
  const input = bytes || [];
  const parts = [];
  const chunk = 3 * 8192;
  for (let start = 0; start < input.length; start += chunk) {
    const end = Math.min(start + chunk, input.length);
    let out = "";
    for (let index = start; index < end; index += 3) {
      const first = input[index] & 0xff;
      const second = index + 1 < end ? input[index + 1] & 0xff : 0;
      const third = index + 2 < end ? input[index + 2] & 0xff : 0;
      const triple = (first << 16) | (second << 8) | third;
      out += BASE64[(triple >> 18) & 63];
      out += BASE64[(triple >> 12) & 63];
      out += index + 1 < end ? BASE64[(triple >> 6) & 63] : "=";
      out += index + 2 < end ? BASE64[triple & 63] : "=";
    }
    parts.push(out);
  }
  return parts.join("");
}

/** Strict widget layout bounds; unknown ids are allowed but bounded. */
export function sanitizeLayout(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  if (!Array.isArray(value.widgets) || value.widgets.length > 24) {
    return null;
  }
  const widgets = [];
  const seen = new Set();
  for (const entry of value.widgets) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return null;
    }
    const id = String(entry.id ?? "");
    if (!/^[a-z][a-z0-9_]{0,29}$/.test(id) || seen.has(id)) {
      return null;
    }
    seen.add(id);
    if (typeof entry.visible !== "boolean") {
      return null;
    }
    const order = Number(entry.order);
    const column = Number(entry.column);
    const span = Number(entry.span);
    const height = Number(entry.height);
    if (!Number.isInteger(order) || order < 0 || order > 1000) {
      return null;
    }
    if (!Number.isInteger(column) || column < 0 || column > 2) {
      return null;
    }
    if (!Number.isInteger(span) || span < 1 || span > 3 - column) {
      return null;
    }
    if (!Number.isFinite(height) || height < 0 || height > 800) {
      return null;
    }
    widgets.push({
      id,
      visible: entry.visible,
      order,
      column,
      span,
      height: Math.round(height),
    });
  }
  const layout = { widgets };
  if (JSON.stringify(layout).length > MAX_LAYOUT_BYTES) {
    return null;
  }
  return layout;
}

export function sanitizeSearchEngineId(value) {
  const text = String(value ?? "").trim();
  if (!text || text.length > 100 || CONTROL_CHARS.test(text)) {
    return "";
  }
  return text;
}
