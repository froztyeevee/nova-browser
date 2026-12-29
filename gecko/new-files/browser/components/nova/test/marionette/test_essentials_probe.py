# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import json
import time

from marionette_harness import MarionetteTestCase


class TestEssentialsProbe(MarionetteTestCase):
    def setUp(self):
        super().setUp()
        self.marionette.set_context("chrome")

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

    def test_probe_globals(self):
        data = self.marionette.execute_script(
            """
            let win = Services.wm.getMostRecentWindow("navigator:browser");
            let doc = win.document;
            return {
              placesCommandHook: typeof win.PlacesCommandHook,
              downloadsPanel: typeof win.DownloadsPanel,
              fullZoom: typeof win.FullZoom,
              zoomManager: typeof win.ZoomManager,
              printUtils: typeof win.PrintUtils,
              aboutReaderParent: typeof win.AboutReaderParent,
              screenshotsUtils: typeof win.ScreenshotsUtils,
              migrationUtils: typeof win.MigrationUtils,
              shellService: typeof win.shellService,
              loginManager: typeof win.LoginManager,
              sessionStore: typeof win.SessionStore,
              isDefaultBrowser: win.shellService
                ? win.shellService.isDefaultBrowser()
                : null,
              novaEnabled: Services.prefs.getBoolPref("browser.nova.enabled", false),
              pdfjsDisabled: Services.prefs.getBoolPref("pdfjs.disabled", false),
              appMenu: !!doc.getElementById("appMenu-popup"),
              downloadsPanelEl: !!doc.getElementById("downloadsPanel"),
              printCmd: !!doc.getElementById("cmd_print"),
              cmdPrintPreviewToggle: !!doc.getElementById("cmd_printPreviewToggle"),
              findbar: !!doc.querySelector("findbar"),
              readerButton: !!doc.getElementById("reader-mode-button"),
              zoomControls: !!doc.getElementById("zoom-controls"),
              screenshotCommand: !!doc.getElementById("Browser:Screenshot"),
              pipCommand: !!doc.getElementById("context_pictureInPicture"),
              keyboardPage: (() => {
                try {
                  return Services.io.newURI("about:keyboard").spec;
                } catch (e) {
                  return String(e);
                }
              })(),
              migratorMenu: !!doc.getElementById("menu_importFromAnotherBrowser")
                || !!doc.getElementById("cmd_file_importFromAnotherBrowser"),
              profileCount: (() => {
                try {
                  return Services.profiles.list ? Services.profiles.list.length : -1;
                } catch (e) {
                  return "error:" + e;
                }
              })(),
            };
            """
        )
        print("PROBE_GLOBALS " + json.dumps(data, indent=2))

    def test_probe_about_pages(self):
        pages = [
            "about:history",
            "about:downloads",
            "about:profiles",
            "about:logins",
            "about:addons",
            "about:keyboard",
            "about:preferences",
            "about:about",
        ]
        for page in pages:
            result = self.marionette.execute_async_script(
                """
                let done = arguments[arguments.length - 1];
                let win = Services.wm.getMostRecentWindow("navigator:browser");
                let tab = win.gBrowser.addTab(arguments[0], {
                  triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
                });
                win.gBrowser.selectedTab = tab;
                let browser = tab.linkedBrowser;
                let timeout = Date.now() + 30000;
                let check = () => {
                  try {
                    let doc = browser.contentDocument;
                    if (
                      browser.currentURI.spec == arguments[0] &&
                      doc &&
                      doc.readyState == "complete"
                    ) {
                      done({
                        url: browser.currentURI.spec,
                        title: doc.title,
                        bodyText: doc.body
                          ? doc.body.textContent.replace(/\\s+/g, " ").trim().slice(0, 200)
                          : "",
                      });
                      return;
                    }
                  } catch (e) {}
                  if (Date.now() > timeout) {
                    done({ url: arguments[0], error: "timeout" });
                    return;
                  }
                  setTimeout(check, 100);
                };
                check();
                """,
                script_args=[page],
            )
            print("PROBE_PAGE " + page + " " + json.dumps(result))
            self.marionette.execute_script(
                """
                let win = Services.wm.getMostRecentWindow("navigator:browser");
                let browser = win.gBrowser.selectedBrowser;
                if (browser.currentURI.spec == arguments[0]) {
                  win.gBrowser.removeTab(win.gBrowser.selectedTab);
                }
                """,
                script_args=[page],
            )

    def test_probe_library(self):
        result = self.marionette.execute_script(
            """
            let win = Services.wm.getMostRecentWindow("navigator:browser");
            win.PlacesCommandHook.showPlacesOrganizer("AllBookmarks");
            let organizer = Services.wm.getMostRecentWindow("Places:Organizer");
            if (!organizer) {
              return { error: "no organizer window" };
            }
            let doc = organizer.document;
            return {
              title: doc.title,
              hasPlacesList: !!doc.getElementById("placesList"),
              hasPlaceContent: !!doc.getElementById("placeContent"),
              hasSearchBox: !!doc.getElementById("searchFilter"),
              hasToolbar: !!doc.getElementById("placesToolbar"),
              menuItems: [...doc.querySelectorAll("menuitem")].length,
              treeItems: doc.getElementById("placesList")
                ? doc.getElementById("placesList").itemCount
                : -1,
            };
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
            win.DownloadsPanel.showPanel().then(
              () => {
                let panel = win.DownloadsPanel.panel;
                let list = win.document.getElementById("downloadsListBox");
                done({
                  open: !!panel && panel.state == "open",
                  hasDownloads: panel ? panel.getAttribute("hasdownloads") : null,
                  listItems: list ? list.itemCount : -1,
                  richlist: !!win.document.getElementById("downloadsListBox"),
                });
              },
              error => done({ error: String(error) })
            );
            """
        )
        print("PROBE_DOWNLOADS " + json.dumps(result))
        self.marionette.execute_script(
            """
            let win = Services.wm.getMostRecentWindow("navigator:browser");
            win.DownloadsPanel.hidePanel();
            """
        )

    def test_probe_findbar_and_reader(self):
        result = self.marionette.execute_async_script(
            """
            let done = arguments[arguments.length - 1];
            (async () => {
              let win = Services.wm.getMostRecentWindow("navigator:browser");
              let fb = await win.gFindBarPromise;
              win.gFindBar.open();
              let out = {
                findbarExists: !!fb,
                hidden: fb ? fb.hidden : null,
                tagName: fb ? fb.localName : null,
                hasFindField: !!(fb && fb._findField),
                shadow: !!(fb && fb.shadowRoot),
                ids: fb ? [...(fb.shadowRoot || fb).querySelectorAll("[id]")]
                  .map(el => el.id).slice(0, 40) : [],
              };
              win.gFindBar.close();
              done(out);
            })().catch(e => done({ error: String(e) }));
            """
        )
        print("PROBE_FINDBAR " + json.dumps(result))

    def test_probe_print_preview_pdf(self):
        result = self.marionette.execute_async_script(
            """
            let done = arguments[arguments.length - 1];
            (async () => {
              let win = Services.wm.getMostRecentWindow("navigator:browser");
              let out = {};
              try {
                win.document.getElementById("cmd_print").doCommand();
                let timeout = Date.now() + 30000;
                let preview = null;
                while (Date.now() < timeout) {
                  preview = win.document.querySelector(".printPreviewBrowser");
                  if (preview) break;
                  await new Promise(r => setTimeout(r, 200));
                }
                out.preview = !!preview;
                if (preview) {
                  out.previewSrc = preview.currentURI ? preview.currentURI.spec : "";
                  out.previewVisible = preview.getBoundingClientRect().height > 0;
                  let pdoc = preview.contentDocument;
                  out.previewDocTitle = pdoc ? pdoc.title : null;
                  out.previewToolbar = pdoc ? !!pdoc.getElementById("print-toolbar") : null;
                  out.previewButtons = pdoc
                    ? [...pdoc.querySelectorAll("button")].map(b => b.id || b.getAttribute("data-l10n-id")).slice(0, 30)
                    : [];
                  win.PrintUtils.escape() || win.document.getElementById("cmd_printPreviewToggle").doCommand();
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
              let out = { url };
              let timeout = Date.now() + 30000;
              while (Date.now() < timeout) {
                try {
                  let doc = browser.contentDocument;
                  if (doc && doc.readyState == "complete" && doc.location.href.includes("pdf")) {
                    out.href = doc.location.href;
                    out.title = doc.title;
                    let embed = doc.querySelector("embed");
                    out.embed = embed ? embed.getAttribute("type") : null;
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

    def test_probe_zoom(self):
        result = self.marionette.execute_script(
            """
            let win = Services.wm.getMostRecentWindow("navigator:browser");
            let before = win.ZoomManager.zoom;
            win.FullZoom.enlarge();
            let enlarged = win.ZoomManager.zoom;
            win.FullZoom.reduce();
            win.FullZoom.reset();
            return {
              before,
              enlarged,
              after: win.ZoomManager.zoom,
              max: win.ZoomManager.MAX,
              min: win.ZoomManager.MIN,
            };
            """
        )
        print("PROBE_ZOOM " + json.dumps(result))
