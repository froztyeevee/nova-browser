# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import json
import time

from marionette_harness import MarionetteTestCase


class TestEssentialsProbe3(MarionetteTestCase):
    def setUp(self):
        super().setUp()
        self.marionette.set_context("chrome")

    def test_probe_about_pages_content(self):
        for page in [
            "about:history",
            "about:downloads",
            "about:profiles",
            "about:logins",
            "about:addons",
            "about:keyboard",
            "about:preferences",
        ]:
            self.marionette.set_context("content")
            out = {}
            try:
                self.marionette.navigate(page)
                out["url"] = self.marionette.get_url()
                out["title"] = self.marionette.title
                out["body"] = self.marionette.execute_script(
                    "return document.body ? document.body.textContent.replace(/\\s+/g, ' ').trim().slice(0, 260) : '';"
                )
                out["readyState"] = self.marionette.execute_script(
                    "return document.readyState;"
                )
            except Exception as exc:
                out["error"] = str(exc)
            print("PROBE_PAGE " + page + " " + json.dumps(out))
            self.marionette.set_context("chrome")

    def test_probe_pdf_content(self):
        self.marionette.execute_script(
            """
            let win = Services.wm.getMostRecentWindow("navigator:browser");
            let pdf =
              "%PDF-1.4\\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\\n" +
              "2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\\n" +
              "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\\n" +
              "xref\\n0 4\\ntrailer<</Root 1 0 R/Size 4>>\\n%%EOF";
            let url = "data:application/pdf;base64," + btoa(pdf);
            win.gBrowser.fixupAndLoadURIString(url, {
              triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
            });
            """
        )
        self.marionette.set_context("content")
        out = {}
        deadline = time.time() + 15
        while time.time() < deadline:
            try:
                out = self.marionette.execute_script(
                    """
                    let app = window.PDFViewerApplication;
                    return {
                      href: location.href.slice(0, 120),
                      title: document.title,
                      embedType: document.querySelector("embed")
                        ? document.querySelector("embed").getAttribute("type")
                        : null,
                      pdfViewerApp: !!app,
                      initialized: app ? !!app.initialized : false,
                      pagesCount: app && app.initialized ? app.pagesCount : -1,
                    };
                    """
                )
                if out.get("initialized"):
                    break
            except Exception as exc:
                out = {"error": str(exc)}
            time.sleep(0.25)
        print("PROBE_PDF " + json.dumps(out))
        self.marionette.set_context("chrome")
        self.marionette.execute_script(
            """
            let win = Services.wm.getMostRecentWindow("navigator:browser");
            win.gBrowser.selectedTab = win.gBrowser.tabs[0];
            """
        )

    def test_probe_print_details(self):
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
                let frame = null;
                while (Date.now() - started < 20000) {
                  let dialogs = win.gBrowser.getTabDialogBox(win.gBrowser.selectedBrowser)
                    .getTabDialogManager()._dialogs;
                  dialog = dialogs[dialogs.length - 1];
                  if (dialog && dialog._frame) {
                    frame = dialog._frame;
                    let href = frame.currentURI ? frame.currentURI.spec : "";
                    if (href.endsWith("print.html")) break;
                  }
                  await new Promise(r => setTimeout(r, 200));
                }
                out.frameSrc = frame && frame.currentURI ? frame.currentURI.spec : "";
                out.remote = frame ? frame.isRemoteBrowser : null;
                let doc = frame && frame.contentDocument;
                out.doc = !!doc;
                if (doc) {
                  out.title = doc.title;
                  out.bodyLoading = doc.body ? doc.body.hasAttribute("loading") : null;
                  out.buttons = [...doc.querySelectorAll("button")].map(b => b.id);
                  out.printButton = !!doc.getElementById("print-button");
                  out.cancelButton = !!doc.getElementById("cancel-button");
                  out.sections = [...doc.querySelectorAll("section[id]")].map(s => s.id);
                }
                let preview = win.PrintUtils.getPreviewBrowser(win.gBrowser.selectedBrowser);
                out.preview = !!preview;
                if (preview) {
                  out.previewSrc = preview.currentURI ? preview.currentURI.spec : "";
                }
                if (doc) {
                  doc.getElementById("cancel-button").click();
                } else if (dialog) {
                  dialog.close();
                }
                await new Promise(r => setTimeout(r, 1500));
                out.closed = !win.document.querySelector(".printPreviewBrowser");
              } catch (e) {
                out.error = String(e);
              }
              done(out);
            })().catch(e => done({ error: String(e) }));
            """
        )
        print("PROBE_PRINT " + json.dumps(result))

    def test_probe_findbar_markup_and_zoom(self):
        result = self.marionette.execute_async_script(
            """
            let done = arguments[arguments.length - 1];
            (async () => {
              let win = Services.wm.getMostRecentWindow("navigator:browser");
              let fb = await win.gFindBarPromise;
              win.gFindBar.open();
              let out = {
                markup: fb.outerHTML.slice(0, 2000),
                properties: Object.keys(fb).slice(0, 40),
              };
              win.gFindBar.close();
              win.gBrowser.fixupAndLoadURIString(
                "data:text/html,<html><body><p>" + "needle ".repeat(50) + "</p></body></html>",
                { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() }
              );
              await new Promise(r => setTimeout(r, 1500));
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
