/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Pure Nova theme validation and resolution.
 *
 * Shared by the browser chrome controller (nova-theme.js), the Nova Home page
 * (through nova-theme-core.mjs) and the node tests. It never touches the DOM
 * or preferences: callers pass pref values in, and every value that reaches
 * CSS is rebuilt here from validated input. */

export const THEME_SCHEMA_VERSION = 1;
export const DEFAULT_ACCENT = "#7955F5";

export const MODE_VALUES = ["system", "light", "dark"];
export const MOTION_VALUES = ["full", "reduced"];

export const MAX_OVERRIDE_CHARS = 2048;
export const MAX_COMMUNITY_CHARS = 16 * 1024;
export const MAX_THEME_NAME_CHARS = 60;
export const MAX_THEME_ID_CHARS = 64;
export const MIN_FONT_SCALE = 80;
export const MAX_FONT_SCALE = 130;

export const THEME_COLOR_KEYS = ["accent", "background", "toolbar", "tab"];
export const THEME_FONT_FAMILIES = ["system", "sans", "serif", "mono"];
export const COMMUNITY_KEYS = [
  "schema_version",
  "id",
  "name",
  "author",
  "colors",
  "font",
];
export const FONT_KEYS = ["family", "scale_percent"];

export const CSS_VARIABLE_NAMES = [
  "--nova-accent",
  "--nova-accent-alt",
  "--nova-accent-contrast",
  "--nova-accent-soft",
  "--nova-bg",
  "--nova-toolbar",
  "--nova-panel",
  "--nova-text",
  "--nova-muted",
  "--nova-border",
  "--nova-focus",
  "--nova-gradient",
  "--nova-motion-duration",
];

/* Palette values mirror browser/components/nova/design-system/tokens.css and
 * its light theme hook. */
const DARK_PALETTE = {
  background: "#090D1B",
  toolbar: "#17152B",
  tab: "#17152B",
  text: "#F4F4FA",
  muted: "#9294A8",
};

const LIGHT_PALETTE = {
  background: "#F4F4FA",
  toolbar: "#FFFFFF",
  tab: "#FFFFFF",
  text: "#17152B",
  muted: "#55576B",
};

const PRIVATE_PALETTE = {
  accent: "#f04b60",
  background: "#0c0608",
  toolbar: "#251016",
  tab: "#1b0a0f",
  text: "#fff1f2",
  muted: "#c9a5aa",
};

const DEFAULT_FONT = { family: "system", scale_percent: 100 };

function hasControlChars(value) {
  return [...String(value)].some(character => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127;
  });
}

export function containsActiveContent(value) {
  const lower = String(value || "").toLowerCase();
  return [
    "<",
    ">",
    "javascript:",
    "vbscript:",
    "data:",
    "http:",
    "https:",
    "url(",
    "expression(",
    "@import",
    "var(",
    "\\",
    "/*",
    "*/",
    "&{",
    "};",
  ].some(needle => lower.includes(needle));
}

/* Canonical lowercase #rrggbb, or "" for anything else. Accepts #rgb. */
export function normalizeHexColor(value) {
  const text = String(value ?? "").trim();
  if (!text.startsWith("#")) {
    return "";
  }
  const hex = text.slice(1).toLowerCase();
  if (!/^[0-9a-f]+$/.test(hex) || (hex.length !== 3 && hex.length !== 6)) {
    return "";
  }
  const full =
    hex.length === 3
      ? [...hex].map(character => character + character).join("")
      : hex;
  return `#${full}`;
}

export function normalizeAccent(value) {
  return normalizeHexColor(value) || DEFAULT_ACCENT;
}

export function normalizeMode(value) {
  const text = String(value ?? "")
    .trim()
    .toLowerCase();
  return MODE_VALUES.includes(text) ? text : "system";
}

export function normalizeMotion(value) {
  const text = String(value ?? "")
    .trim()
    .toLowerCase();
  return MOTION_VALUES.includes(text) ? text : "";
}

/* Concrete light/dark scheme for a mode preference. */
export function resolveColorMode(value, systemDark) {
  const mode = normalizeMode(value);
  if (mode === "light" || mode === "dark") {
    return mode;
  }
  return systemDark ? "dark" : "light";
}

/* Reduced motion wins when either the pref or the OS asks for it. */
export function resolveMotion(value, osReducedMotion) {
  return normalizeMotion(value) === "reduced" || osReducedMotion
    ? "reduced"
    : "full";
}

function parseHexChannels(value) {
  const hex = normalizeHexColor(value);
  if (!hex) {
    return null;
  }
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

export function mixColors(a, b, ratio) {
  const first = parseHexChannels(a);
  const second = parseHexChannels(b);
  if (!first || !second) {
    return "";
  }
  const amount = Math.min(1, Math.max(0, Number(ratio) || 0));
  const channel = index =>
    Math.round(first[index] + (second[index] - first[index]) * amount);
  return `#${[channel(0), channel(1), channel(2)]
    .map(value => value.toString(16).padStart(2, "0"))
    .join("")}`;
}

export function withAlpha(value, alpha) {
  const channels = parseHexChannels(value);
  if (!channels) {
    return "";
  }
  const amount = Math.min(1, Math.max(0, Number(alpha) || 0));
  return `rgba(${channels.join(", ")}, ${amount})`;
}

export function relativeLuminance(value) {
  const channels = parseHexChannels(value);
  if (!channels) {
    return null;
  }
  const linear = channel => {
    const scaled = channel / 255;
    return scaled <= 0.04045
      ? scaled / 12.92
      : ((scaled + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * linear(channels[0]) +
    0.7152 * linear(channels[1]) +
    0.0722 * linear(channels[2])
  );
}

export function contrastRatio(a, b) {
  const first = relativeLuminance(a);
  const second = relativeLuminance(b);
  if (first === null || second === null) {
    return null;
  }
  const high = Math.max(first, second);
  const low = Math.min(first, second);
  return (high + 0.05) / (low + 0.05);
}

export function bestTextColor(background) {
  const dark = contrastRatio("#000000", background);
  const light = contrastRatio("#ffffff", background);
  if (dark === null || light === null) {
    return "#F4F4FA";
  }
  return dark >= light ? "#000000" : "#ffffff";
}

function readableMuted(text, background) {
  const mixed = mixColors(text, background, 0.34);
  if (!mixed) {
    return text;
  }
  return (contrastRatio(mixed, background) ?? 0) >= 4.5 ? mixed : text;
}

function plainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

const EMPTY_DOCUMENT = Symbol("empty-document");

function parseJsonDocument(value, maxChars, label, errors) {
  if (typeof value !== "string") {
    return value === null || value === undefined ? EMPTY_DOCUMENT : value;
  }
  const text = value.trim();
  if (!text) {
    return EMPTY_DOCUMENT;
  }
  if (text.length > maxChars) {
    errors.push(`${label} is too large.`);
    return EMPTY_DOCUMENT;
  }
  try {
    return JSON.parse(text);
  } catch {
    errors.push(`${label} is not valid JSON.`);
    return EMPTY_DOCUMENT;
  }
}

function emptyResult(errors) {
  return errors.length
    ? { ok: false, errors, colors: {} }
    : { ok: true, errors: [], colors: {} };
}

/* Color overrides for the Gaming and Everyday layers. */
export function parseThemeOverrides(value) {
  const errors = [];
  const data = parseJsonDocument(
    value,
    MAX_OVERRIDE_CHARS,
    "Theme overrides",
    errors
  );
  if (data === EMPTY_DOCUMENT) {
    return emptyResult(errors);
  }
  if (!plainObject(data)) {
    return {
      ok: false,
      errors: ["Theme overrides must be a JSON object."],
      colors: {},
    };
  }
  for (const key of Object.keys(data)) {
    if (!THEME_COLOR_KEYS.includes(key)) {
      errors.push(`Unknown theme override '${key}'.`);
    }
  }
  const colors = {};
  for (const key of THEME_COLOR_KEYS) {
    if (!(key in data)) {
      continue;
    }
    const color = normalizeHexColor(data[key]);
    if (!color) {
      errors.push(`Theme override '${key}' must be a hex color.`);
    } else {
      colors[key] = color;
    }
  }
  return errors.length
    ? { ok: false, errors, colors: {} }
    : { ok: true, errors: [], colors };
}

function validThemeId(value) {
  const text = String(value ?? "").trim();
  return (
    !!text.length &&
    text.length <= MAX_THEME_ID_CHARS &&
    /^[a-z0-9._-]+$/.test(text) &&
    !text.startsWith(".") &&
    !text.endsWith(".")
  );
}

function validLabel(value, required, errors, label) {
  const text = String(value ?? "").trim();
  if (!text) {
    if (required) {
      errors.push(`${label} is required.`);
    }
    return "";
  }
  if (text.length > MAX_THEME_NAME_CHARS) {
    errors.push(`${label} must be at most ${MAX_THEME_NAME_CHARS} characters.`);
  }
  if (hasControlChars(text)) {
    errors.push(`${label} contains control characters.`);
  }
  if (containsActiveContent(text)) {
    errors.push(`${label} may only be plain text.`);
  }
  return text;
}

/* A community theme document: colors and an allowlisted font only. */
export function parseCommunityTheme(value) {
  const errors = [];
  const data = parseJsonDocument(
    value,
    MAX_COMMUNITY_CHARS,
    "Theme file",
    errors
  );
  if (data === EMPTY_DOCUMENT) {
    if (!errors.length) {
      errors.push("Theme file is empty.");
    }
    return { ok: false, errors, theme: null };
  }
  if (!plainObject(data)) {
    return { ok: false, errors: ["Theme must be a JSON object."], theme: null };
  }
  for (const key of Object.keys(data)) {
    if (!COMMUNITY_KEYS.includes(key)) {
      errors.push(`Unknown theme field '${key}'.`);
    }
  }
  const version =
    data.schema_version === undefined
      ? THEME_SCHEMA_VERSION
      : data.schema_version;
  if (version !== THEME_SCHEMA_VERSION) {
    errors.push(`Theme schema version ${version} is not supported.`);
  }
  if (!validThemeId(data.id)) {
    errors.push(
      `Theme id must be 1-${MAX_THEME_ID_CHARS} characters of a-z, 0-9, '.', '_' or '-'.`
    );
  }
  const themeName = validLabel(data.name, true, errors, "Theme name");
  const author = validLabel(data.author, false, errors, "Theme author");

  const colors = {};
  if (data.colors !== undefined) {
    if (!plainObject(data.colors)) {
      errors.push("Theme colors must be a JSON object.");
    } else {
      for (const key of Object.keys(data.colors)) {
        if (!THEME_COLOR_KEYS.includes(key)) {
          errors.push(`Unknown theme color '${key}'.`);
        }
      }
      for (const key of THEME_COLOR_KEYS) {
        if (!(key in data.colors)) {
          continue;
        }
        const color = normalizeHexColor(data.colors[key]);
        if (!color) {
          errors.push(`Theme color '${key}' must be a hex color.`);
        } else {
          colors[key] = color;
        }
      }
    }
  }
  if (!Object.keys(colors).length && errors.length === 0) {
    errors.push("Theme needs at least one color.");
  }

  const font = { ...DEFAULT_FONT };
  if (data.font !== undefined) {
    if (!plainObject(data.font)) {
      errors.push("Theme font must be a JSON object.");
    } else {
      for (const key of Object.keys(data.font)) {
        if (!FONT_KEYS.includes(key)) {
          errors.push(`Unknown theme font field '${key}'.`);
        }
      }
      if (data.font.family !== undefined) {
        if (!THEME_FONT_FAMILIES.includes(data.font.family)) {
          errors.push("Theme font family is not supported.");
        } else {
          font.family = data.font.family;
        }
      }
      if (data.font.scale_percent !== undefined) {
        const scale = data.font.scale_percent;
        if (
          !Number.isInteger(scale) ||
          scale < MIN_FONT_SCALE ||
          scale > MAX_FONT_SCALE
        ) {
          errors.push(
            `Theme text scale must be ${MIN_FONT_SCALE}-${MAX_FONT_SCALE}%.`
          );
        } else {
          font.scale_percent = scale;
        }
      }
    }
  }

  if (errors.length) {
    return { ok: false, errors, theme: null };
  }
  return {
    ok: true,
    errors: [],
    theme: {
      schema_version: THEME_SCHEMA_VERSION,
      id: String(data.id).trim(),
      name: themeName,
      author,
      colors,
      font,
    },
  };
}

/* Normalized JSON for export, or "" when the theme is invalid. */
export function exportCommunityTheme(theme) {
  const parsed = parseCommunityTheme(theme);
  return parsed.ok ? JSON.stringify(parsed.theme, null, 2) : "";
}

export function atmosphereGradient(accent, background) {
  const first = parseHexChannels(accent) || parseHexChannels(DEFAULT_ACCENT);
  const second = parseHexChannels(background) || parseHexChannels("#090D1B");
  return (
    `radial-gradient(1100px 520px at 12% -12%, rgba(${first[0]}, ${first[1]}, ${first[2]}, 0.20), transparent 62%), ` +
    `radial-gradient(900px 460px at 88% -6%, rgba(${second[0]}, ${second[1]}, ${second[2]}, 0.45), transparent 66%), ` +
    `radial-gradient(640px 320px at 50% 110%, rgba(${first[0]}, ${first[1]}, ${first[2]}, 0.10), transparent 70%)`
  );
}

function hasDocument(value) {
  if (value === null || value === undefined) {
    return false;
  }
  return typeof value !== "string" || value.trim() !== "";
}

/*
 * Resolve the theme for one surface.
 *
 * Layers, bottom to top: light/dark base palette, Everyday overrides, Gaming
 * overrides (only while gaming is active), the community theme, then the
 * explicit accent preference. A private window ignores all of them and keeps
 * the red edition.
 */
export function resolveTheme(input = {}) {
  const options = plainObject(input) ? input : {};
  const isPrivate = options.private === true;
  const mode = isPrivate
    ? "dark"
    : resolveColorMode(options.mode, options.systemDark !== false);
  const motion = resolveMotion(
    options.motion,
    options.osReducedMotion === true
  );
  const base = mode === "light" ? LIGHT_PALETTE : DARK_PALETTE;
  const colors = { ...base };
  const notices = [];
  let variant = "";
  let community = null;

  if (isPrivate) {
    Object.assign(colors, PRIVATE_PALETTE);
  } else {
    const layers = [
      ["everyday", true],
      ["gaming", options.gamingActive === true],
    ];
    for (const [source, active] of layers) {
      if (!active || !hasDocument(options[source])) {
        continue;
      }
      const parsed = parseThemeOverrides(options[source]);
      if (!parsed.ok) {
        notices.push(...parsed.errors.map(error => `${source}: ${error}`));
        continue;
      }
      if (Object.keys(parsed.colors).length) {
        Object.assign(colors, parsed.colors);
        variant = source;
      }
    }
    if (hasDocument(options.community)) {
      const parsed = parseCommunityTheme(options.community);
      if (parsed.ok) {
        community = parsed.theme;
        Object.assign(colors, parsed.theme.colors);
      } else {
        notices.push(...parsed.errors);
      }
    }
  }

  const accentPreference = isPrivate ? "" : normalizeHexColor(options.accent);
  const accent =
    accentPreference ||
    normalizeHexColor(colors.accent) ||
    (isPrivate ? PRIVATE_PALETTE.accent : DEFAULT_ACCENT);

  let text = colors.text;
  let muted = colors.muted;
  if (!isPrivate && colors.background !== base.background) {
    text = bestTextColor(colors.background);
    muted = readableMuted(text, colors.background);
  }
  const border = withAlpha(text, mode === "light" ? 0.16 : 0.22);
  const accentAlt = mixColors(accent, "#20D9F2", 0.45) || accent;

  const cssVars = {
    "--nova-accent": accent,
    "--nova-accent-alt": accentAlt,
    "--nova-accent-contrast": bestTextColor(accent),
    "--nova-accent-soft": withAlpha(accent, 0.16),
    "--nova-bg": colors.background,
    "--nova-toolbar": colors.toolbar,
    "--nova-panel": colors.tab,
    "--nova-text": text,
    "--nova-muted": muted,
    "--nova-border": border,
    "--nova-focus": accent,
    "--nova-gradient": atmosphereGradient(accent, colors.background),
    "--nova-motion-duration": motion === "reduced" ? "0ms" : "160ms",
  };

  return {
    mode,
    motion,
    variant,
    accent,
    community,
    colors: { ...colors, text, muted },
    cssVars,
    notices,
  };
}
