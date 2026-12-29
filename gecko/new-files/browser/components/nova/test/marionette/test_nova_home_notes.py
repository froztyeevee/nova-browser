# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import os
import time

from marionette_driver.by import By
from marionette_harness import MarionetteTestCase


class TestNovaHomeNotes(MarionetteTestCase):
    def setUp(self):
        super().setUp()
        self.marionette.set_context("chrome")
        self.marionette.execute_script(
            "Services.prefs.clearUserPref('nova.home.notes');"
        )
        self.marionette.set_context("content")

    def test_saved_tab_group_can_be_opened_from_home(self):
        self.marionette.set_context("chrome")
        group_id = self.marionette.execute_async_script(
            """
            const done = arguments[arguments.length - 1];
            (async () => {
              const win = Services.wm.getMostRecentWindow("navigator:browser");
              const options = {
                triggeringPrincipal:
                  Services.scriptSecurityManager.getSystemPrincipal(),
              };
              const tabs = [
                win.gBrowser.addTab("about:robots", options),
                win.gBrowser.addTab("about:about", options),
              ];
              const { TabStateFlusher } = ChromeUtils.importESModule(
                "resource:///modules/sessionstore/TabStateFlusher.sys.mjs"
              );
              await Promise.all(
                tabs.map(tab => TabStateFlusher.flush(tab.linkedBrowser))
              );
              const group = win.gBrowser.addTabGroup(tabs, {
                color: "blue",
                label: "Nova saved group test",
              });
              const saved = new Promise(resolve =>
                group.addEventListener("TabGroupSaved", resolve, { once: true })
              );
              const removed = new Promise(resolve =>
                group.addEventListener("TabGroupRemoved", resolve, { once: true })
              );
              group.saveAndClose();
              await Promise.all([saved, removed]);
              const id = group.id;
              await TabStateFlusher.flushWindow(win);
              done({
                id,
                saved: SessionStore.getSavedTabGroups().map(group => ({
                  id: group.id,
                  name: group.name,
                  tabs: group.tabs.length,
                })),
              });
            })().catch(error => done({ error: error.message }));
            """
        )
        self.assertTrue(
            any(group["id"] == group_id["id"] for group in group_id["saved"]),
            f"Test fixture did not persist its saved group: {group_id}",
        )
        group_id = group_id["id"]
        self.marionette.set_context("content")
        self.marionette.navigate("about:home")

        widget_ready = self.marionette.execute_async_script(
            """
            const done = arguments[arguments.length - 1];
            const deadline = Date.now() + 10000;
            const poll = () => {
              const widget = document.getElementById("saved-groups-widget");
              if (widget || Date.now() >= deadline) {
                done({
                  widget: !!widget,
                  groups: window.NovaHome?.getConfig?.().saved_groups ?? null,
                });
                return;
              }
              setTimeout(poll, 100);
            };
            poll();
            """
        )
        self.assertTrue(
            widget_ready["widget"],
            f"Saved groups widget missing from the loaded browser resources: {widget_ready}",
        )

        deadline = time.time() + 10
        while time.time() < deadline:
            groups = self.marionette.find_elements(
                By.CSS_SELECTOR, "#saved-groups .saved-group-card"
            )
            if groups:
                break
            time.sleep(0.1)
        else:
            state = self.marionette.execute_script(
                """
                return {
                  groups: window.NovaHome?.getConfig?.().saved_groups ?? null,
                  keys: Object.keys(window.NovaHome?.getConfig?.() ?? {}),
                  hasApi: !!window.NovaHome,
                  cards: document.querySelectorAll(
                    "#saved-groups .saved-group-card"
                  ).length,
                };
                """
            )
            self.fail(f"Saved tab group did not appear on Nova Home: {state}")

        self.assertIn("Nova saved group test", groups[0].text)
        groups[0].click()

        self.marionette.set_context("chrome")
        deadline = time.time() + 15
        restored = False
        while time.time() < deadline:
            restored = self.marionette.execute_script(
                """
                const win = Services.wm.getMostRecentWindow("navigator:browser");
                return win.gBrowser.tabGroups.some(group =>
                  group.id === arguments[0] &&
                  group.label === "Nova saved group test" &&
                  group.tabs.length === 2
                );
                """,
                script_args=[group_id],
            )
            if restored:
                break
            time.sleep(0.1)
        self.assertTrue(restored, "Saved group should reopen as a native tab group")

    def test_notes_save_to_profile(self):
        self.marionette.navigate("about:home")
        deadline = time.time() + 30
        while time.time() < deadline:
            if self.marionette.execute_script(
                "return !!document.getElementById('notes-widget');"
            ):
                break
            time.sleep(0.1)
        else:
            self.fail("Nova Home notes widget did not load")

        self.marionette.find_element(By.ID, "note-new").click()
        title = self.marionette.find_element(By.ID, "note-title")
        title.clear()
        title.send_keys("Gecko notes test")
        body = self.marionette.find_element(By.ID, "note-body")
        body.send_keys("Stored locally by Nova.")

        self.marionette.set_context("chrome")
        deadline = time.time() + 10
        notes = []
        while time.time() < deadline:
            notes = self.marionette.execute_script(
                """
                try {
                  return JSON.parse(
                    Services.prefs.getStringPref("nova.home.notes", "[]")
                  );
                } catch {
                  return [];
                }
                """
            )
            if notes and notes[0].get("title") == "Gecko notes test":
                break
            time.sleep(0.1)
        self.assertEqual(len(notes), 1)
        self.assertEqual(notes[0]["body"], "Stored locally by Nova.")
        self.assertEqual(notes[0]["pinned"], False)
        screenshot_path = os.environ.get("NOVA_TEST_SCREENSHOT")
        if screenshot_path:
            self.marionette.set_context("content")
            os.makedirs(os.path.dirname(screenshot_path), exist_ok=True)
            with open(screenshot_path, "wb") as screenshot_file:
                screenshot_file.write(self.marionette.screenshot(format="binary"))
