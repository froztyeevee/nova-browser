# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import json
import time

from marionette_harness import MarionetteTestCase


class TestEssentialsProbe4(MarionetteTestCase):
    def setUp(self):
        super().setUp()
        self.marionette.set_context("chrome")
        self.marionette.timeout.script = 60

    def test_probe_about_about(self):
        self.marionette.set_context("content")
        self.marionette.navigate("about:about")
        body = self.marionette.execute_script(
            "return document.body ? document.body.textContent.replace(/\\s+/g, ' ').trim() : '';"
        )
        links = self.marionette.execute_script(
            "return [...document.querySelectorAll('a')].map(a => a.getAttribute('href'));"
        )
        print("PROBE_ABOUT_ABOUT " + json.dumps({"body": body[:800], "links": links}))
        self.marionette.set_context("chrome")

    def test_probe_library_history_search(self):
        result = self.marionette.execute_async_script(
            """
            let done = arguments[arguments.length - 1];
            (async () => {
              let win = Services.wm.getMostRecentWindow("navigator:browser");
              let { PlacesUtils } = ChromeUtils.importESModule(
                "resource://gre/modules/PlacesUtils.sys.mjs"
              );
              await PlacesUtils.history.insert({
                url: "https://example.com/nova-history-probe",
                title: "Nova History Probe",
                visits: [{
                  transitionType: PlacesUtils.history.TRANSITION_TYPED,
                  date: new Date(),
                }],
              });
              win.PlacesCommandHook.showPlacesOrganizer("History");
              let started = Date.now();
              let organizer;
              while (Date.now() - started < 8000) {
                organizer = Services.wm.getMostRecentWindow("Places:Organizer");
                if (organizer && organizer.document.readyState == "complete") break;
                await new Promise(r => setTimeout(r, 200));
              }
              let out = {};
              if (!organizer) {
                done({ error: "no organizer" });
                return;
              }
              let doc = organizer.document;
              let content = doc.getElementById("placeContent");
              out.viewRows = content && content.view ? content.view.rowCount : -1;
              let search = doc.getElementById("searchFilter");
              out.searchInput = !!search;
              if (search) {
                search.value = "Nova History Probe";
                search.doCommand ? search.doCommand() : search.dispatchEvent(new Event("command", { bubbles: true }));
                search.dispatchEvent(new Event("input", { bubbles: true }));
                await new Promise(r => setTimeout(r, 1500));
                content = doc.getElementById("placeContent");
                out.searchRows = content && content.view ? content.view.rowCount : -1;
                out.firstTitle = content && content.view && content.view.rowCount
                  ? content.view.getCellText(0, content.columns.getColumnAt(1))
                  : null;
              }
              organizer.close();
              done(out);
            })().catch(e => done({ error: String(e) }));
            """
        )
        print("PROBE_LIBRARY_HISTORY " + json.dumps(result))

    def test_probe_find_in_page(self):
        result = self.marionette.execute_async_script(
            """
            let done = arguments[arguments.length - 1];
            (async () => {
              let win = Services.wm.getMostRecentWindow("navigator:browser");
              win.gBrowser.fixupAndLoadURIString(
                "data:text/html,<html><body><p>alpha needle beta needle gamma</p></body></html>",
                { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() }
              );
              await new Promise(r => setTimeout(r, 1200));
              let fb = await win.gFindBarPromise;
              win.gFindBar.open();
              await new Promise(r => setTimeout(r, 300));
              win.gFindBar._findField.value = "needle";
              win.gFindBar._findField.dispatchEvent(new Event("input", { bubbles: true }));
              let started = Date.now();
              while (Date.now() - started < 8000) {
                if (win.gFindBar._foundMatches) break;
                await new Promise(r => setTimeout(r, 200));
              }
              let out = {
                foundMatches: win.gFindBar._foundMatches,
                statusText: win.gFindBar._findStatusDesc
                  ? win.gFindBar._findStatusDesc.textContent
                  : null,
              };
              win.gFindBar.close();
              done(out);
            })().catch(e => done({ error: String(e) }));
            """
        )
        print("PROBE_FIND " + json.dumps(result))

    def test_probe_reader_mode(self):
        result = self.marionette.execute_async_script(
            """
            let done = arguments[arguments.length - 1];
            (async () => {
              let win = Services.wm.getMostRecentWindow("navigator:browser");
              let text = "The quick brown fox jumps over the lazy dog. ".repeat(60);
              let html =
                "<html><head><title>Nova Reader Probe</title></head><body><article><h1>Nova Reader Probe</h1><p>" +
                text.split(". ").join(".</p><p>") +
                "</p></article></body></html>";
              win.gBrowser.fixupAndLoadURIString(
                "data:text/html;charset=utf-8," + encodeURIComponent(html),
                { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() }
              );
              await new Promise(r => setTimeout(r, 2000));
              let browser = win.gBrowser.selectedBrowser;
              let out = { isArticle: browser.isArticle };
              let actor = browser.browsingContext.currentWindowGlobal.getActor("AboutReader");
              out.hasActor = !!actor;
              if (actor) {
                actor.sendAsyncMessage("Reader:ToggleReaderMode", {});
                let started = Date.now();
                while (Date.now() - started < 10000) {
                  out.url = browser.currentURI.spec;
                  if (out.url.startsWith("about:reader")) break;
                  await new Promise(r => setTimeout(r, 300));
                }
                out.enteredReader = out.url && out.url.startsWith("about:reader");
              }
              done(out);
            })().catch(e => done({ error: String(e) }));
            """
        )
        print("PROBE_READER " + json.dumps(result))
