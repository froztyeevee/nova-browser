# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import json
import time

from marionette_harness import MarionetteTestCase


class TestEssentialsProbe2(MarionetteTestCase):
    def setUp(self):
        super().setUp()
        self.marionette.set_context("chrome")

    def test_probe_about_pages(self):
        pages = ["about:history", "about:downloads", "about:profiles", "about:logins"]
        for page in pages:
            result = self.marionette.execute_async_script(
                """
                let done = arguments[arguments.length - 1];
                let page = arguments[0];
                let win = Services.wm.getMostRecentWindow("navigator:browser");
                let tab = win.gBrowser.addTab(page, {
                  triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
                });
                win.gBrowser.selectedTab = tab;
                let browser = tab.linkedBrowser;
                let started = Date.now();
                let state = {};
                let check = () => {
                  try {
                    state.url = browser.currentURI.spec;
                    let doc = browser.contentDocument;
                    state.readyState = doc ? doc.readyState : "no-doc";
                    if (doc && doc.readyState == "complete") {
                      state.title = doc.title;
                      state.body = doc.body
                        ? doc.body.textContent.replace(/\\s+/g, " ").trim().slice(0, 300)
                        : "";
                      win.gBrowser.removeTab(tab);
                      done(state);
                      return;
                    }
                  } catch (e) {
                    state.error = String(e);
                  }
                  if (Date.now() - started > 10000) {
                    state.timeout = true;
                    win.gBrowser.removeTab(tab);
                    done(state);
                    return;
                  }
                  setTimeout(check, 150);
                };
                check();
                """,
                script_args=[page],
            )
            print("PROBE_PAGE " + page + " " + json.dumps(result))

    def test_probe_library(self):
        result = self.marionette.execute_async_script(
            """
            let done = arguments[arguments.length - 1];
            let win = Services.wm.getMostRecentWindow("navigator:browser");
            try {
              win.PlacesCommandHook.showPlacesOrganizer("AllBookmarks");
            } catch (e) {
              done({ error: String(e) });
              return;
            }
            let started = Date.now();
            let check = () => {
              let organizer = Services.wm.getMostRecentWindow("Places:Organizer");
              if (organizer && organizer.document.readyState == "complete") {
                let doc = organizer.document;
                done({
                  title: doc.title,
                  windowType: doc.documentElement.getAttribute("windowtype"),
                  hasPlacesList: !!doc.getElementById("placesList"),
                  hasPlaceContent: !!doc.getElementById("placeContent"),
                  hasSearchBox: !!doc.getElementById("searchFilter"),
                  hasToolbar: !!doc.getElementById("placesToolbar"),
                  placesListItems: doc.getElementById("placesList")
                    ? doc.getElementById("placesList").itemCount
                    : -1,
                  menuItems: [...doc.querySelectorAll("menuitem")].map(
                    m => m.getAttribute("id") || m.getAttribute("label")
                  ).slice(0, 40),
                });
                return;
              }
              if (Date.now() - started > 8000) {
                done({ timeout: true, windows: Services.wm.getWindowEnumerator()
                  ? "enumerator-null" : "no-enum" });
                return;
              }
              setTimeout(check, 200);
            };
            check();
            """
        )
        print("PROBE_LIBRARY " + json.dumps(result))
        self.marionette.execute_script(
            """
            let organizer = Services.wm.getMostRecentWindow("Places:Organizer");
            if (organizer) {
              organizer.close();
            }
            """
        )

    def test_probe_downloads_panel(self):
        result = self.marionette.execute_async_script(
            """
            let done = arguments[arguments.length - 1];
            let win = Services.wm.getMostRecentWindow("navigator:browser");
            let out = { showPanelType: typeof win.DownloadsPanel.showPanel };
            try {
              win.DownloadsPanel.showPanel();
            } catch (e) {
              out.error = String(e);
            }
            let started = Date.now();
            let check = () => {
              let panel = win.DownloadsPanel.panel;
              out.panelState = panel ? panel.state : "no-panel";
              if (panel && panel.state == "open") {
                out.hasDownloads = panel.getAttribute("hasdownloads");
                out.panelId = panel.id;
                let list = win.document.getElementById("downloadsListBox");
                out.listItems = list ? list.itemCount : -1;
                win.DownloadsPanel.hidePanel();
                done(out);
                return;
              }
              if (Date.now() - started > 8000) {
                out.timeout = true;
                done(out);
                return;
              }
              setTimeout(check, 150);
            };
            check();
            """
        )
        print("PROBE_DOWNLOADS " + json.dumps(result))

    def test_probe_print(self):
        result = self.marionette.execute_async_script(
            """
            let done = arguments[arguments.length - 1];
            (async () => {
              let win = Services.wm.getMostRecentWindow("navigator:browser");
              let out = {};
              try {
                win.document.getElementById("cmd_print").doCommand();
                let started = Date.now();
                let dialog = null;
                while (Date.now() - started < 20000) {
                  let dialogs = win.gBrowser.getTabDialogBox(win.gBrowser.selectedBrowser)
                    .getTabDialogManager()._dialogs;
                  dialog = dialogs[dialogs.length - 1];
                  if (dialog) break;
                  await new Promise(r => setTimeout(r, 200));
                }
                out.dialog = !!dialog;
                if (dialog) {
                  let frame = dialog._frame;
                  out.frameSrc = frame && frame.currentURI ? frame.currentURI.spec : "";
                  let doc = frame && frame.contentDocument;
                  out.settingsTitle = doc ? doc.title : null;
                  out.settingsButtons = doc
                    ? [...doc.querySelectorAll("button")].map(b => b.id)
                    : [];
                  let preview = win.PrintUtils.getPreviewBrowser(win.gBrowser.selectedBrowser);
                  out.preview = !!preview;
                  if (preview) {
                    out.previewSrc = preview.currentURI ? preview.currentURI.spec : "";
                  }
                  let cancel = doc && doc.getElementById("cancel-button");
                  if (cancel) {
                    cancel.click();
                  } else {
                    dialog.close();
                  }
                  await new Promise(r => setTimeout(r, 1500));
                  out.closed = !win.document.querySelector(".printPreviewBrowser");
                }
              } catch (e) {
                out.error = String(e);
              }
              done(out);
            })().catch(e => done({ error: String(e) }));
            """
        )
        print("PROBE_PRINT " + json.dumps(result))

    def test_probe_pdf(self):
        result = self.marionette.execute_async_script(
            """
            let done = arguments[arguments.length - 1];
            (async () => {
              let win = Services.wm.getMostRecentWindow("navigator:browser");
              let pdf =
                "%PDF-1.4\\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\\n" +
                "2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\\n" +
                "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\\n" +
                "xref\\n0 4\\ntrailer<</Root 1 0 R/Size 4>>\\n%%EOF";
              let url = "data:application/pdf;base64," + btoa(pdf);
              let tab = win.gBrowser.addTab(url, {
                triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
              });
              win.gBrowser.selectedTab = tab;
              let browser = tab.linkedBrowser;
              let out = {};
              let started = Date.now();
              while (Date.now() - started < 15000) {
                try {
                  let doc = browser.contentDocument;
                  if (doc) {
                    out.href = doc.location.href;
                    out.title = doc.title;
                    let embed = doc.querySelector("embed");
                    out.embedType = embed ? embed.getAttribute("type") : null;
                    let viewer = doc.defaultView && doc.defaultView.PDFViewerApplication;
                    out.pdfViewerApp = !!viewer;
                    if (viewer && viewer.initialized) {
                      out.pagesCount = viewer.pagesCount;
                      out.pdfLoaded = true;
                      break;
                    }
                  }
                } catch (e) {
                  out.error = String(e);
                }
                await new Promise(r => setTimeout(r, 250));
              }
              win.gBrowser.removeTab(tab);
              done(out);
            })().catch(e => done({ error: String(e) }));
            """
        )
        print("PROBE_PDF " + json.dumps(result))

    def test_probe_zoom_logins_profiles_migration(self):
        result = self.marionette.execute_script(
            """
            let win = Services.wm.getMostRecentWindow("navigator:browser");
            let { LoginManager } = ChromeUtils.importESModule(
              "resource://gre/modules/LoginManager.sys.mjs"
            );
            let { MigrationUtils } = ChromeUtils.importESModule(
              "resource:///modules/MigrationUtils.sys.mjs"
            );
            let shell = win.shellService;
            if (!shell) {
              shell = Cc["@mozilla.org/browser/shell-service;1"].getService(
                Ci.nsIShellService
              );
            }
            let profiles = Cc["@mozilla.org/toolkit/profile-service;1"].getService(
              Ci.nsIToolkitProfileService
            );
            let out = {
              isDefaultBrowser: shell.isDefaultBrowser && shell.isDefaultBrowser(false),
              shellType: typeof shell,
              migrators: MigrationUtils.availableMigrators,
              profileNames: [],
              loginCount: -1,
              loginManagerType: typeof LoginManager,
            };
            for (let profile of profiles.profiles) {
              out.profileNames.push({ name: profile.name, path: "" + profile.rootDir.path });
            }
            return out;
            """
        )
        print("PROBE_MISC " + json.dumps(result))

    def test_probe_findbar_details_and_zoom(self):
        result = self.marionette.execute_async_script(
            """
            let done = arguments[arguments.length - 1];
            (async () => {
              let win = Services.wm.getMostRecentWindow("navigator:browser");
              let fb = await win.gFindBarPromise;
              win.gFindBar.open();
              let out = {
                markup: fb.outerHTML.slice(0, 1200),
              };
              win.gFindBar.close();
              win.gBrowser.loadURI(
                "data:text/html,<html><body><p>" + "needle ".repeat(50) + "</p></body></html>",
                { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() }
              );
              await new Promise(r => setTimeout(r, 800));
              out.zoomBefore = win.ZoomManager.zoom;
              win.FullZoom.enlarge();
              out.zoomAfterEnlarge = win.ZoomManager.zoom;
              win.FullZoom.reduce();
              out.zoomAfterReduce = win.ZoomManager.zoom;
              win.FullZoom.reset();
              done(out);
            })().catch(e => done({ error: String(e) }));
            """
        )
        print("PROBE_FINDBAR_ZOOM " + json.dumps(result))
