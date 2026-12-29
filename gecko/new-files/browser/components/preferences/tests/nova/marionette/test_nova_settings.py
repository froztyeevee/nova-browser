# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import time

from marionette_harness import MarionetteTestCase


class TestNovaSettings(MarionetteTestCase):
    HTTPS_ONLY_PREF = "dom.security.https_only_mode"
    COOKIE_PREF = "network.cookie.cookieBehavior"

    def setUp(self):
        super().setUp()
        self.marionette.set_context("chrome")
        self.original_https_only = self.marionette.execute_script(
            "return Services.prefs.getBoolPref(arguments[0]);",
            script_args=[self.HTTPS_ONLY_PREF],
        )
        self.original_cookie_behavior = self.marionette.execute_script(
            """
            return {
              hasUserValue: Services.prefs.prefHasUserValue(arguments[0]),
              value: Services.prefs.getIntPref(arguments[0]),
            };
            """,
            script_args=[self.COOKIE_PREF],
        )

    def tearDown(self):
        try:
            self.marionette.set_context("chrome")
            self.marionette.execute_script(
                "Services.prefs.clearUserPref(arguments[0]);",
                script_args=[self.HTTPS_ONLY_PREF],
            )
            original = self.original_cookie_behavior
            self.marionette.execute_script(
                """
                if (arguments[1]) {
                  Services.prefs.setIntPref(arguments[0], arguments[2]);
                } else {
                  Services.prefs.clearUserPref(arguments[0]);
                }
                """,
                script_args=[
                    self.COOKIE_PREF,
                    original["hasUserValue"],
                    original["value"],
                ],
            )
        finally:
            super().tearDown()

    def wait_for(self, script, args=None, timeout=30):
        deadline = time.time() + timeout
        while time.time() < deadline:
            result = self.marionette.execute_script(
                script, script_args=args if args is not None else []
            )
            if result:
                return result
            time.sleep(0.25)
        raise AssertionError(f"Timed out waiting for: {script}")

    def open_pane(self, pane_id):
        self.marionette.execute_script(
            """
            let win = Services.wm.getMostRecentWindow("navigator:browser");
            win.openPreferences(arguments[0]);
            """,
            script_args=[pane_id],
        )
        self.wait_for(
            """
            let win = Services.wm.getMostRecentWindow("navigator:browser");
            let doc = win.gBrowser.selectedBrowser.contentDocument;
            let pane = doc && doc.querySelector(
              `setting-pane[data-category="${arguments[0]}"]`
            );
            return pane && pane.initialized;
            """,
            [pane_id],
        )

    def test_nova_panes_load(self):
        for pane_id, selector, control_id in [
            ("paneNovaShields", "#setting-control-novaHttpsOnly", "moz-toggle"),
            (
                "paneNovaPerformance",
                "#setting-control-novaUnloadTabsOnLowMemory",
                "moz-toggle",
            ),
            ("paneNovaAbout", "#setting-control-novaAboutVersion", "moz-box-item"),
        ]:
            self.open_pane(pane_id)
            found = self.marionette.execute_script(
                """
                let win = Services.wm.getMostRecentWindow("navigator:browser");
                let doc = win.gBrowser.selectedBrowser.contentDocument;
                let control = doc.querySelector(arguments[0]);
                return !!control && !!control.querySelector(arguments[1]);
                """,
                script_args=[selector, control_id],
            )
            self.assertTrue(found, f"{pane_id} missing {selector}")

    def test_nova_settings_searchable(self):
        self.open_pane("paneNovaShields")
        self.marionette.execute_async_script(
            """
            let done = arguments[arguments.length - 1];
            let win = Services.wm.getMostRecentWindow("navigator:browser");
            let doc = win.gBrowser.selectedBrowser.contentDocument;
            doc.defaultView.gSearchResultsPane.initializeCategories().then(
              () => done(true),
              error => done(String(error))
            );
            """
        )
        self.wait_for(
            """
            let win = Services.wm.getMostRecentWindow("navigator:browser");
            let doc = win.gBrowser.selectedBrowser.contentDocument;
            let input = doc.querySelector(
              "#setting-control-novaTabUnloadTimeout moz-input-number"
            );
            return !!input && !!input.label;
            """
        )
        self.marionette.execute_script(
            """
            let win = Services.wm.getMostRecentWindow("navigator:browser");
            let doc = win.gBrowser.selectedBrowser.contentDocument;
            let search = doc.getElementById("searchInput");
            search.value = "Minimum inactive time";
            search.dispatchEvent(new Event("input", { bubbles: true }));
            """
        )
        self.wait_for(
            """
            let win = Services.wm.getMostRecentWindow("navigator:browser");
            let doc = win.gBrowser.selectedBrowser.contentDocument;
            let results = doc.defaultView.gSearchResultsPane;
            return results.searchCompleted &&
              results.query === "minimum inactive time";
            """
        )
        matched = self.marionette.execute_script(
            """
            let win = Services.wm.getMostRecentWindow("navigator:browser");
            let doc = win.gBrowser.selectedBrowser.contentDocument;
            let control = doc.querySelector("#setting-control-novaTabUnloadTimeout");
            let group = control && control.closest("setting-group");
            let pane = control && control.closest("setting-pane");
            return {
              matched: !!group && !group.classList.contains("visually-hidden"),
              groupClasses: group ? group.className : "no-group",
              groupHidden: group ? group.hidden : null,
              groupText: group ? group.textContent.trim().slice(0, 300) : "",
              controlText: control ? control.textContent.trim().slice(0, 300) : "",
              shadowText: control && control.shadowRoot
                ? control.shadowRoot.textContent.trim().slice(0, 300)
                : "",
              paneClasses: pane ? pane.className : "no-pane",
              paneHidden: pane ? pane.hidden : null,
            };
            """
        )
        self.assertTrue(
            matched["matched"],
            f"Nova Performance settings not indexed by search: {matched}",
        )

    def test_nova_shields_reset(self):
        self.open_pane("paneNovaShields")
        self.marionette.execute_script(
            "Services.prefs.setBoolPref(arguments[0], true);",
            script_args=[self.HTTPS_ONLY_PREF],
        )
        self.wait_for(
            "return Services.prefs.prefHasUserValue(arguments[0]);",
            [self.HTTPS_ONLY_PREF],
        )
        self.marionette.execute_script(
            """
            let win = Services.wm.getMostRecentWindow("navigator:browser");
            let doc = win.gBrowser.selectedBrowser.contentDocument;
            let control = doc.querySelector("#setting-control-novaShieldsReset");
            control.querySelector("moz-button").click();
            """
        )
        self.wait_for(
            "return !Services.prefs.prefHasUserValue(arguments[0]);",
            [self.HTTPS_ONLY_PREF],
        )

    def test_nova_system_info_renders(self):
        self.open_pane("paneNovaPerformance")
        rendered = self.wait_for(
            """
            let win = Services.wm.getMostRecentWindow("navigator:browser");
            let doc = win.gBrowser.selectedBrowser.contentDocument;
            let info = doc.querySelector(
              "#setting-control-novaSystemInfo nova-system-info"
            );
            if (!info || !info.processUsage) {
              return false;
            }
            let args = JSON.parse(info.processUsage);
            let usage = info.shadowRoot.querySelector(
              "[data-l10n-id='nova-performance-process-usage']"
            );
            return (
              !!args.memory &&
              !!args.processes &&
              !!usage &&
              !!usage.textContent.trim() &&
              !!info.shadowRoot.querySelector(
                "[data-l10n-id^='nova-performance-acceleration']"
              )
            );
            """
        )
        self.assertTrue(rendered, "Nova system information did not render")

    def test_nova_action_buttons_open_dialogs(self):
        self.open_pane("paneNovaShields")
        for control_id in ("novaShieldsExceptions", "novaClearBrowsingData"):
            self.marionette.execute_script(
                """
                let win = Services.wm.getMostRecentWindow("navigator:browser");
                let doc = win.gBrowser.selectedBrowser.contentDocument;
                let control = doc.querySelector(
                  "#setting-control-" + arguments[0]
                );
                control.querySelector("moz-box-button").click();
                """,
                script_args=[control_id],
            )
            self.wait_for(
                """
                let win = Services.wm.getMostRecentWindow("navigator:browser");
                let doc = win.gBrowser.selectedBrowser.contentDocument;
                return !doc.getElementById("dialogStack").hidden;
                """
            )
            self.marionette.execute_script(
                """
                let win = Services.wm.getMostRecentWindow("navigator:browser");
                let doc = win.gBrowser.selectedBrowser.contentDocument;
                doc.defaultView.gSubDialog.close();
                """
            )
            self.wait_for(
                """
                let win = Services.wm.getMostRecentWindow("navigator:browser");
                let doc = win.gBrowser.selectedBrowser.contentDocument;
                return doc.getElementById("dialogStack").hidden;
                """
            )

    def test_nova_about_values(self):
        self.open_pane("paneNovaAbout")
        values = self.wait_for(
            """
            let win = Services.wm.getMostRecentWindow("navigator:browser");
            let doc = win.gBrowser.selectedBrowser.contentDocument;
            let version = doc.querySelector(
              "#setting-control-novaAboutVersion moz-box-item"
            );
            let product = doc.querySelector(
              "#setting-control-novaAboutProduct moz-box-item"
            );
            let support = doc.querySelector(
              "#setting-control-novaAboutSupportLink moz-box-link"
            );
            if (
              !version ||
              !version.description ||
              !product ||
              !product.description
            ) {
              return false;
            }
            return {
              version: version.description,
              product: product.description,
              supportHref: support ? support.href : "",
            };
            """
        )
        self.assertEqual(values["product"], "Nova")
        self.assertTrue(values["version"])
        self.assertEqual(values["supportHref"], "https://carlss0n.com/nova")

    def test_cookie_behavior_roundtrip(self):
        self.open_pane("paneNovaShields")
        self.marionette.execute_script(
            """
            let win = Services.wm.getMostRecentWindow("navigator:browser");
            let doc = win.gBrowser.selectedBrowser.contentDocument;
            let select = doc.querySelector(
              "#setting-control-novaCookieBehavior moz-select"
            );
            select.value = "4";
            select.dispatchEvent(new Event("change", { bubbles: true }));
            """
        )
        self.wait_for(
            "return Services.prefs.getIntPref(arguments[0]) === 4;",
            [self.COOKIE_PREF],
        )
        self.marionette.execute_script(
            "Services.prefs.setIntPref(arguments[0], 0);",
            script_args=[self.COOKIE_PREF],
        )
        self.wait_for(
            """
            let win = Services.wm.getMostRecentWindow("navigator:browser");
            let doc = win.gBrowser.selectedBrowser.contentDocument;
            let select = doc.querySelector(
              "#setting-control-novaCookieBehavior moz-select"
            );
            return select.value === "0";
            """
        )

    def test_https_only_toggle_persists(self):
        self.open_pane("paneNovaShields")
        new_value = not self.original_https_only
        self.marionette.execute_script(
            """
            let win = Services.wm.getMostRecentWindow("navigator:browser");
            let doc = win.gBrowser.selectedBrowser.contentDocument;
            let control = doc.querySelector("#setting-control-novaHttpsOnly");
            if (!control) {
              throw new Error("Nova HTTPS-Only control not found");
            }
            control.querySelector("moz-toggle").click();
            """
        )
        self.wait_for(
            "return Services.prefs.getBoolPref(arguments[0]) === arguments[1];",
            [self.HTTPS_ONLY_PREF, new_value],
        )

        self.marionette.restart(in_app=True)

        self.assertEqual(
            self.marionette.execute_script(
                "return Services.prefs.getBoolPref(arguments[0]);",
                script_args=[self.HTTPS_ONLY_PREF],
            ),
            new_value,
            "HTTPS-Only pref did not survive restart",
        )
