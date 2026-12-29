/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this file,
 * You can obtain one at http://mozilla.org/MPL/2.0/. */

/* global gSubDialog, gotoPref */

import { Preferences } from "chrome://global/content/preferences/Preferences.mjs";
import { SettingGroupManager } from "chrome://browser/content/preferences/config/SettingGroupManager.mjs";
import { html, nothing } from "chrome://global/content/vendor/lit.all.mjs";
import { MozLitElement } from "chrome://global/content/lit-utils.mjs";

const { AddonManager } = ChromeUtils.importESModule(
  "resource://gre/modules/AddonManager.sys.mjs"
);
const { AppConstants } = ChromeUtils.importESModule(
  "resource://gre/modules/AppConstants.sys.mjs"
);

const NOVA_SUPPORT_URL = "https://carlss0n.com/nova";

const NOVA_SHIELD_PREFS = [
  "browser.contentblocking.category",
  "network.cookie.cookieBehavior",
  "dom.security.https_only_mode",
  "dom.security.https_only_mode_pbm",
  "network.trr.mode",
  "network.trr.uri",
  "privacy.resistFingerprinting",
  "dom.disable_open_during_load",
  "browser.safebrowsing.malware.enabled",
  "browser.safebrowsing.phishing.enabled",
  "browser.safebrowsing.downloads.enabled",
  "browser.safebrowsing.downloads.remote.block_potentially_unwanted",
  "browser.safebrowsing.downloads.remote.block_uncommon",
];

const NOVA_PERFORMANCE_PREFS = [
  "browser.tabs.unloadOnLowMemory",
  "browser.tabs.min_inactive_duration_before_unload",
  "dom.ipc.processCount",
];

// Settings for these prefs use their own Preference instance instead of
// Preferences.addAll so that the same pref can also be registered by another
// pane without a duplicate-registration error.
/** @type {Map<string, import("chrome://global/content/preferences/Preference.mjs").Preference>} */
const detachedPreferences = new Map();

/**
 * @param {string} prefId
 * @param {"bool" | "int" | "string"} type
 */
function getPreference(prefId, type) {
  let pref = detachedPreferences.get(prefId);
  if (!pref) {
    pref =
      Preferences.get(prefId) ??
      new Preferences.Preference({ id: prefId, type });
    detachedPreferences.set(prefId, pref);
  }
  return pref;
}

/**
 * Registers a Setting backed by a pref without registering the pref itself.
 *
 * @param {string} id
 * @param {string} prefId
 * @param {"bool" | "int" | "string"} type
 * @param {object} [config] Extra SettingConfig fields. `get` and `set` receive
 *   the raw pref value in place of the usual first argument.
 */
function addPrefSetting(id, prefId, type, config = {}) {
  let pref = getPreference(prefId, type);
  let { get, set, setup, disabled, ...rest } = config;
  Preferences.addSetting({
    id,
    ...rest,
    get: (_, deps, setting) =>
      get ? get(pref.value, deps, setting) : pref.value,
    set: (value, deps, setting) => {
      let newValue = set ? set(value, deps, setting) : value;
      if (newValue !== undefined) {
        pref.value = newValue;
      }
    },
    setup(emitChange) {
      let observer = {
        observe() {
          pref.value = pref.valueFromPreferences;
          emitChange();
        },
      };
      Services.prefs.addObserver(prefId, observer);
      let teardown = setup?.(emitChange);
      return () => {
        Services.prefs.removeObserver(prefId, observer);
        teardown?.();
      };
    },
    disabled: (deps, setting) =>
      Services.prefs.prefIsLocked(prefId) || !!disabled?.(deps, setting),
  });
}

/**
 * @param {string[]} prefIds
 */
function resetPrefs(prefIds) {
  for (let prefId of prefIds) {
    detachedPreferences.get(prefId)?.reset();
  }
}

class NovaSystemInfo extends MozLitElement {
  static properties = {
    processUsage: { type: String },
    compositor: { type: String },
    accelerated: { type: Boolean },
    gpu: { type: String },
    failed: { type: Boolean },
  };

  constructor() {
    super();
    this.processUsage = "";
    this.compositor = "";
    this.accelerated = false;
    this.gpu = "";
    this.failed = false;
  }

  connectedCallback() {
    super.connectedCallback();
    this.refresh();
  }

  async refresh() {
    this.failed = false;
    try {
      let info = await ChromeUtils.requestProcInfo();
      let children = info.children ?? [];
      let memory = children.reduce(
        (total, child) => total + child.memory,
        info.memory
      );
      this.processUsage = JSON.stringify({
        processes: String(children.length + 1),
        memory: (memory / (1024 * 1024)).toFixed(0),
      });
    } catch (ex) {
      console.error("Unable to read process information", ex);
      this.failed = true;
    }

    let win = window.browsingContext?.topChromeWindow ?? window;
    this.compositor = win.windowUtils?.layerManagerType ?? "";
    this.accelerated =
      !!this.compositor &&
      this.compositor != "Basic" &&
      this.compositor != "None" &&
      !this.compositor.includes("Software");

    try {
      let gfxInfo = Cc["@mozilla.org/gfx/info;1"].getService(Ci.nsIGfxInfo);
      this.gpu = gfxInfo.adapterDescription ?? "";
    } catch (ex) {
      this.gpu = "";
    }
  }

  render() {
    return html`
      <style>
        .nova-system-info {
          display: flex;
          flex-direction: column;
          gap: 8px;
          align-items: flex-start;
        }
        .nova-system-info p {
          margin: 0;
        }
      </style>
      <div class="nova-system-info">
        ${this.processUsage
          ? html`<p
              data-l10n-id="nova-performance-process-usage"
              data-l10n-args=${this.processUsage}
            ></p>`
          : nothing}
        ${this.compositor
          ? html`<p
              data-l10n-id="nova-performance-compositor"
              data-l10n-args=${JSON.stringify({ compositor: this.compositor })}
            ></p>`
          : nothing}
        <p
          data-l10n-id=${this.accelerated
            ? "nova-performance-acceleration-enabled"
            : "nova-performance-acceleration-disabled"}
        ></p>
        ${this.gpu
          ? html`<p
              data-l10n-id="nova-performance-gpu"
              data-l10n-args=${JSON.stringify({ gpu: this.gpu })}
            ></p>`
          : nothing}
        ${this.failed
          ? html`<p
              data-l10n-id="nova-performance-system-info-unavailable"
            ></p>`
          : nothing}
        <moz-button
          data-l10n-id="nova-performance-refresh-button"
          @click=${this.refresh}
        ></moz-button>
      </div>
    `;
  }
}
customElements.define("nova-system-info", NovaSystemInfo);

class NovaBitwardenStatus extends MozLitElement {
  static properties = {
    status: { type: String },
  };

  constructor() {
    super();
    this.status = "checking";
  }

  connectedCallback() {
    super.connectedCallback();
    this.refresh();
  }

  async refresh() {
    try {
      const addon = await AddonManager.getAddonByID(
        "{446900e4-71c2-419f-a6a7-df9c091e268b}"
      );
      this.status = !addon
        ? "not-installed"
        : addon.appDisabled || addon.userDisabled
          ? "disabled"
          : "installed";
    } catch (error) {
      console.error("Could not check the Bitwarden extension", error);
      this.status = "unavailable";
    }
  }

  render() {
    const messageIds = {
      checking: "nova-bitwarden-status-checking",
      "not-installed": "nova-bitwarden-status-not-installed",
      disabled: "nova-bitwarden-status-disabled",
      installed: "nova-bitwarden-status-installed",
      unavailable: "nova-bitwarden-status-unavailable",
    };
    return html`<p
      role="status"
      data-l10n-id=${messageIds[this.status] || messageIds.unavailable}
    ></p>`;
  }
}

customElements.define("nova-bitwarden-status", NovaBitwardenStatus);

for (const id of [
  "novaBitwardenStatus",
  "novaBitwardenInstall",
  "novaBitwardenManagePasswords",
  "novaBitwardenNativeUnavailable",
  "novaBitwardenCliDocs",
]) {
  Preferences.addSetting({ id });
}

// Nova Shields

addPrefSetting("novaEtpMode", "browser.contentblocking.category", "string", {
  get: value => value || "standard",
});

addPrefSetting("novaCookieBehavior", "network.cookie.cookieBehavior", "int", {
  get: value => String(value),
  set: value => Number(value),
});

addPrefSetting("novaHttpsOnly", "dom.security.https_only_mode", "bool");
addPrefSetting("novaHttpsOnlyPBM", "dom.security.https_only_mode_pbm", "bool");

addPrefSetting("novaDohMode", "network.trr.mode", "int", {
  get: value => (value == 2 || value == 3 ? String(value) : "0"),
  set: value => Number(value),
});

addPrefSetting("novaDohUri", "network.trr.uri", "string", {
  deps: ["novaDohMode"],
  visible({ novaDohMode }) {
    return novaDohMode.value != "0";
  },
});

addPrefSetting(
  "novaResistFingerprinting",
  "privacy.resistFingerprinting",
  "bool"
);
addPrefSetting("novaBlockPopups", "dom.disable_open_during_load", "bool");

addPrefSetting(
  "novaSafeBrowsingMalware",
  "browser.safebrowsing.malware.enabled",
  "bool"
);
addPrefSetting(
  "novaSafeBrowsingPhishing",
  "browser.safebrowsing.phishing.enabled",
  "bool"
);
addPrefSetting(
  "novaSafeBrowsingDownloads",
  "browser.safebrowsing.downloads.enabled",
  "bool"
);
addPrefSetting(
  "novaSafeBrowsingUnwanted",
  "browser.safebrowsing.downloads.remote.block_potentially_unwanted",
  "bool"
);
addPrefSetting(
  "novaSafeBrowsingUncommon",
  "browser.safebrowsing.downloads.remote.block_uncommon",
  "bool"
);

Preferences.addSetting({
  id: "novaEtpCustomize",
  onUserClick(event) {
    event.preventDefault();
    gotoPref("etp");
  },
});

Preferences.addSetting({
  id: "novaShieldsExceptions",
  disabled: () =>
    Services.prefs.prefIsLocked(
      "pref.privacy.disable_button.tracking_protection_exceptions"
    ),
  onUserClick() {
    gSubDialog.open(
      "chrome://browser/content/preferences/dialogs/permissions.xhtml",
      undefined,
      {
        permissionType: "trackingprotection",
        disableETPVisible: true,
        prefilledHost: "",
        hideStatusColumn: true,
      }
    );
  },
});

Preferences.addSetting({
  id: "novaClearBrowsingData",
  onUserClick() {
    gSubDialog.open("chrome://browser/content/sanitize_v2.xhtml", {
      features: "resizable=no",
    });
  },
});

Preferences.addSetting({
  id: "novaShieldsReset",
  onUserClick() {
    resetPrefs(NOVA_SHIELD_PREFS);
  },
});

SettingGroupManager.registerGroups({
  novaBitwardenOverview: {
    l10nId: "nova-bitwarden-overview-group",
    headingLevel: 2,
    iconSrc: "chrome://global/skin/icons/security.svg",
    items: [
      {
        id: "novaBitwardenStatus",
        control: "nova-bitwarden-status",
      },
      {
        id: "novaBitwardenInstall",
        control: "moz-box-link",
        l10nId: "nova-bitwarden-install-extension",
        controlAttrs: {
          href: "https://addons.mozilla.org/firefox/addon/bitwarden-password-manager/",
          target: "_blank",
          rel: "noopener noreferrer",
        },
      },
      {
        id: "novaBitwardenManagePasswords",
        control: "moz-box-link",
        l10nId: "nova-bitwarden-manage-passwords",
        controlAttrs: { href: "about:logins" },
      },
    ],
  },
  novaBitwardenNative: {
    l10nId: "nova-bitwarden-native-group",
    headingLevel: 2,
    items: [
      {
        id: "novaBitwardenNativeUnavailable",
        control: "moz-message-bar",
        l10nId: "nova-bitwarden-native-unavailable",
        controlAttrs: { role: "status" },
      },
      {
        id: "novaBitwardenCliDocs",
        control: "moz-box-link",
        l10nId: "nova-bitwarden-cli-docs",
        controlAttrs: {
          href: "https://bitwarden.com/help/cli/",
          target: "_blank",
          rel: "noopener noreferrer",
        },
      },
    ],
  },
  novaShieldsProtections: {
    l10nId: "nova-shields-protections-group",
    headingLevel: 2,
    iconSrc: "chrome://browser/skin/tracking-protection.svg",
    items: [
      {
        id: "novaEtpMode",
        control: "moz-radio-group",
        l10nId: "nova-shields-etp-mode",
        options: [
          {
            id: "novaEtpStandard",
            value: "standard",
            l10nId: "nova-shields-etp-standard",
          },
          {
            id: "novaEtpStrict",
            value: "strict",
            l10nId: "nova-shields-etp-strict",
          },
          {
            id: "novaEtpCustom",
            value: "custom",
            l10nId: "nova-shields-etp-custom",
          },
        ],
      },
      {
        id: "novaEtpCustomize",
        control: "moz-box-button",
        l10nId: "nova-shields-etp-customize",
      },
      {
        id: "novaCookieBehavior",
        control: "moz-select",
        l10nId: "nova-shields-cookie-behavior",
        options: [
          { value: "0", l10nId: "nova-shields-cookie-accept" },
          { value: "5", l10nId: "nova-shields-cookie-isolate" },
          { value: "4", l10nId: "nova-shields-cookie-block-cross-site" },
          { value: "3", l10nId: "nova-shields-cookie-block-unvisited" },
          { value: "1", l10nId: "nova-shields-cookie-block-all-cross-site" },
          { value: "2", l10nId: "nova-shields-cookie-block-all" },
        ],
      },
      {
        id: "novaHttpsOnly",
        control: "moz-toggle",
        l10nId: "nova-shields-https-only",
      },
      {
        id: "novaHttpsOnlyPBM",
        control: "moz-toggle",
        l10nId: "nova-shields-https-only-pbm",
      },
      {
        id: "novaDohMode",
        control: "moz-select",
        l10nId: "nova-shields-doh-mode",
        options: [
          { value: "0", l10nId: "nova-shields-doh-off" },
          { value: "2", l10nId: "nova-shields-doh-fallback" },
          { value: "3", l10nId: "nova-shields-doh-only" },
        ],
      },
      {
        id: "novaDohUri",
        control: "moz-input-text",
        l10nId: "nova-shields-doh-uri",
      },
      {
        id: "novaResistFingerprinting",
        control: "moz-toggle",
        l10nId: "nova-shields-rfp",
      },
      {
        id: "novaBlockPopups",
        control: "moz-toggle",
        l10nId: "nova-shields-popups",
      },
    ],
  },
  novaShieldsSafety: {
    l10nId: "nova-shields-safety-group",
    headingLevel: 2,
    iconSrc: "chrome://global/skin/icons/security.svg",
    items: [
      {
        id: "novaSafeBrowsingMalware",
        control: "moz-toggle",
        l10nId: "nova-shields-safebrowsing-malware",
      },
      {
        id: "novaSafeBrowsingPhishing",
        control: "moz-toggle",
        l10nId: "nova-shields-safebrowsing-phishing",
      },
      {
        id: "novaSafeBrowsingDownloadsGroup",
        control: "moz-fieldset",
        l10nId: "nova-shields-safebrowsing-downloads-group",
        headingLevel: 3,
        items: [
          {
            id: "novaSafeBrowsingDownloads",
            control: "moz-toggle",
            l10nId: "nova-shields-safebrowsing-downloads",
          },
          {
            id: "novaSafeBrowsingUnwanted",
            control: "moz-checkbox",
            l10nId: "nova-shields-safebrowsing-unwanted",
            deps: ["novaSafeBrowsingDownloads"],
            disabled: ({ novaSafeBrowsingDownloads }) =>
              !novaSafeBrowsingDownloads.value,
          },
          {
            id: "novaSafeBrowsingUncommon",
            control: "moz-checkbox",
            l10nId: "nova-shields-safebrowsing-uncommon",
            deps: ["novaSafeBrowsingDownloads"],
            disabled: ({ novaSafeBrowsingDownloads }) =>
              !novaSafeBrowsingDownloads.value,
          },
        ],
      },
    ],
  },
  novaShieldsActions: {
    l10nId: "nova-shields-actions-group",
    headingLevel: 2,
    iconSrc: "chrome://global/skin/icons/settings.svg",
    items: [
      {
        id: "novaShieldsExceptions",
        control: "moz-box-button",
        l10nId: "nova-shields-manage-exceptions",
      },
      {
        id: "novaClearBrowsingData",
        control: "moz-box-button",
        l10nId: "nova-shields-clear-data",
      },
    ],
  },
  novaShieldsEngine: {
    headingLevel: 2,
    items: [
      {
        id: "novaShieldsEngineUnavailable",
        control: "moz-message-bar",
        l10nId: "nova-shields-engine-unavailable",
        controlAttrs: { role: "status" },
      },
    ],
  },
  novaShieldsReset: {
    l10nId: "nova-shields-reset-group",
    headingLevel: 2,
    iconSrc: "chrome://global/skin/icons/undo.svg",
    items: [
      {
        id: "novaShieldsReset",
        control: "moz-button",
        l10nId: "nova-shields-reset-button",
      },
    ],
  },
});

Preferences.addSetting({ id: "novaShieldsEngineUnavailable" });
Preferences.addSetting({ id: "novaSafeBrowsingDownloadsGroup" });

// Nova Performance

addPrefSetting(
  "novaUnloadTabsOnLowMemory",
  "browser.tabs.unloadOnLowMemory",
  "bool"
);

addPrefSetting(
  "novaTabUnloadTimeout",
  "browser.tabs.min_inactive_duration_before_unload",
  "int",
  {
    deps: ["novaUnloadTabsOnLowMemory"],
    disabled({ novaUnloadTabsOnLowMemory }) {
      return !novaUnloadTabsOnLowMemory.value;
    },
    get: value => Math.round(value / 60000),
    set: value => {
      let minutes = Math.round(Number(value));
      if (!Number.isFinite(minutes)) {
        return undefined;
      }
      return Math.min(1440, Math.max(1, minutes)) * 60000;
    },
  }
);

addPrefSetting("novaContentProcessCount", "dom.ipc.processCount", "int", {
  get: value => String(value),
  set: value => {
    let count = Math.round(Number(value));
    if (!Number.isFinite(count)) {
      return undefined;
    }
    return Math.min(64, Math.max(1, count));
  },
});

Preferences.addSetting({ id: "novaSystemInfo" });

Preferences.addSetting({
  id: "novaPerformanceReset",
  onUserClick() {
    resetPrefs(NOVA_PERFORMANCE_PREFS);
  },
});

SettingGroupManager.registerGroups({
  novaPerformanceTabs: {
    l10nId: "nova-performance-tabs-group",
    headingLevel: 2,
    iconSrc: "chrome://browser/skin/tabs.svg",
    items: [
      {
        id: "novaUnloadTabsOnLowMemory",
        control: "moz-toggle",
        l10nId: "nova-performance-unload-on-low-memory",
      },
      {
        id: "novaTabUnloadTimeout",
        control: "moz-input-number",
        l10nId: "nova-performance-unload-timeout",
      },
    ],
  },
  novaPerformanceProcesses: {
    l10nId: "nova-performance-processes-group",
    headingLevel: 2,
    iconSrc: "chrome://global/skin/icons/performance.svg",
    items: [
      {
        id: "novaContentProcessCount",
        control: "moz-input-number",
        l10nId: "nova-performance-content-processes",
      },
      {
        id: "novaSystemInfoHeading",
        control: "moz-fieldset",
        l10nId: "nova-performance-system-info-heading",
        headingLevel: 3,
        items: [
          {
            id: "novaSystemInfo",
            control: "nova-system-info",
          },
        ],
      },
      {
        id: "novaPerformanceOpenSupport",
        control: "moz-box-link",
        l10nId: "nova-performance-open-support",
        controlAttrs: { href: "about:support" },
      },
    ],
  },
  novaPerformanceUnavailable: {
    headingLevel: 2,
    items: [
      {
        id: "novaPerformanceUnavailable",
        control: "moz-message-bar",
        l10nId: "nova-performance-unavailable",
        controlAttrs: { role: "status" },
      },
    ],
  },
  novaPerformanceReset: {
    l10nId: "nova-performance-reset-group",
    headingLevel: 2,
    iconSrc: "chrome://global/skin/icons/undo.svg",
    items: [
      {
        id: "novaPerformanceReset",
        control: "moz-button",
        l10nId: "nova-performance-reset-button",
      },
    ],
  },
});

Preferences.addSetting({ id: "novaSystemInfoHeading" });
Preferences.addSetting({ id: "novaPerformanceOpenSupport" });
Preferences.addSetting({ id: "novaPerformanceUnavailable" });

// About Nova

/**
 * @param {string} id
 * @param {string} l10nId
 * @param {() => Record<string, string>} [getArgs]
 */
function addInfoSetting(id, l10nId, getArgs) {
  Preferences.addSetting({
    id,
    getControlConfig(config) {
      return {
        ...config,
        l10nId,
        l10nArgs: getArgs?.(),
      };
    },
  });
}

addInfoSetting("novaAboutProduct", "nova-about-product", () => ({
  name: Services.appinfo.name,
}));
addInfoSetting("novaAboutVersion", "nova-about-version", () => ({
  version: AppConstants.MOZ_APP_VERSION_DISPLAY ?? AppConstants.MOZ_APP_VERSION,
}));
addInfoSetting("novaAboutChannel", "nova-about-channel", () => ({
  channel: AppConstants.MOZ_UPDATE_CHANNEL,
}));
addInfoSetting("novaAboutBuildId", "nova-about-build-id", () => ({
  buildId: Services.appinfo.appBuildID,
}));
addInfoSetting("novaAboutOs", "nova-about-os", () => {
  let version = "";
  try {
    version = Services.sysinfo.getProperty("version");
  } catch (ex) {
    version = "";
  }
  return { os: [Services.appinfo.OS, version].filter(Boolean).join(" ") };
});
addInfoSetting(
  "novaAboutCpu",
  Services.appinfo.is64Bit ? "nova-about-cpu-64" : "nova-about-cpu-32",
  () => ({ abi: Services.appinfo.XPCOMABI })
);

Preferences.addSetting({ id: "novaAboutSupportLink" });
Preferences.addSetting({ id: "novaAboutTroubleshootingLink" });
Preferences.addSetting({ id: "novaAboutUpdateUnavailable" });

SettingGroupManager.registerGroups({
  novaAboutBuild: {
    l10nId: "nova-about-build-group",
    headingLevel: 2,
    iconSrc: "chrome://browser/content/nova/brand/nova-logo.png",
    items: [
      {
        id: "novaAboutBuildList",
        control: "moz-box-group",
        items: [
          { id: "novaAboutProduct", control: "moz-box-item" },
          { id: "novaAboutVersion", control: "moz-box-item" },
          { id: "novaAboutChannel", control: "moz-box-item" },
          { id: "novaAboutBuildId", control: "moz-box-item" },
          { id: "novaAboutOs", control: "moz-box-item" },
          { id: "novaAboutCpu", control: "moz-box-item" },
        ],
      },
    ],
  },
  novaAboutLinks: {
    l10nId: "nova-about-links-group",
    headingLevel: 2,
    iconSrc: "chrome://global/skin/icons/help.svg",
    items: [
      {
        id: "novaAboutSupportLink",
        control: "moz-box-link",
        l10nId: "nova-about-support-link",
        controlAttrs: { href: NOVA_SUPPORT_URL },
      },
      {
        id: "novaAboutTroubleshootingLink",
        control: "moz-box-link",
        l10nId: "nova-about-troubleshooting-link",
        controlAttrs: { href: "about:support" },
      },
      {
        id: "novaAboutUpdateUnavailable",
        control: "moz-message-bar",
        l10nId: "nova-about-update-unavailable",
        controlAttrs: { role: "status" },
      },
    ],
  },
});

Preferences.addSetting({ id: "novaAboutBuildList" });
