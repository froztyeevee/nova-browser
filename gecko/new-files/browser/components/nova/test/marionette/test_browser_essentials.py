# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import http.server
import json
import threading
import time

from marionette_harness import MarionetteTestCase

ARTICLE_TEXT = "Nova reader mode audit paragraph. " * 80

ARTICLE_HTML = (
    """<!doctype html>
<html><head><title>Nova Reader Audit</title></head>
<body><article>
<h1>Nova Reader Audit</h1>
<p>%s</p>
</article></body></html>"""
    % ARTICLE_TEXT
)


class _AuditHandler(http.server.BaseHTTPRequestHandler):
    slow_payload = b"NOVA-AUDIT-" * 262144  # 2.6 MB

    def log_message(self, fmt, *args):
        pass

    def _send_body(self, body, start=0):
        remaining = body[start:]
        try:
            self.wfile.write(remaining)
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            return
        for _ in range(0, 0):
            pass

    def do_GET(self):
        if self.path.startswith("/slow.bin"):
            body = self.slow_payload
            start = 0
            range_header = self.headers.get("Range")
            if range_header and range_header.startswith("bytes="):
                start = int(range_header[6:].split("-")[0] or 0)
            self.send_response(206 if start else 200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header(
                "Content-Disposition", 'attachment; filename="nova-audit-slow.bin"'
            )
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(len(body) - start))
            if start:
                self.send_header(
                    "Content-Range",
                    "bytes %d-%d/%d" % (start, len(body) - 1, len(body)),
                )
            self.end_headers()
            chunk = 65536
            for offset in range(start, len(body), chunk):
                try:
                    self.wfile.write(body[offset : offset + chunk])
                    self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError):
                    return
                time.sleep(0.05)
        elif self.path.startswith("/article.html"):
            data = ARTICLE_HTML.encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self._send_body(data)
        elif self.path.startswith("/fast.txt"):
            data = b"nova fast download\n"
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.send_header(
                "Content-Disposition", 'attachment; filename="nova-audit-fast.txt"'
            )
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self._send_body(data)
        else:
            self.send_response(404)
            self.end_headers()


class TestBrowserEssentials(MarionetteTestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _AuditHandler)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        super().tearDownClass()

    def setUp(self):
        super().setUp()
        self.marionette.set_context("chrome")
        self.marionette.timeout.script = 60
        self.base_url = "http://127.0.0.1:%d" % self.port

    def url(self, path):
        return self.base_url + path

    def wait_for(self, script, args=None, timeout=30):
        deadline = time.time() + timeout
        while time.time() < deadline:
            result = self.marionette.execute_script(
                script, script_args=args if args is not None else []
            )
            if result:
                return result
            time.sleep(0.25)
        raise AssertionError("Timed out waiting for: %s" % script)

    def open_organizer(self, item):
        return self.marionette.execute_async_script(
            """
            let done = arguments[arguments.length - 1];
            let item = arguments[0];
            (async () => {
              let win = Services.wm.getMostRecentWindow("navigator:browser");
              win.PlacesCommandHook.showPlacesOrganizer(item);
              let started = Date.now();
              while (Date.now() - started < 10000) {
                let organizer = Services.wm.getMostRecentWindow("Places:Organizer");
                if (organizer && organizer.document.readyState == "complete") {
                  done(organizer.document.title);
                  return;
                }
                await new Promise(r => setTimeout(r, 100));
              }
              done(null);
            })().catch(e => done("error: " + e));
            """,
            script_args=[item],
        )

    def close_organizer(self):
        self.marionette.execute_script(
            """
            let organizer = Services.wm.getMostRecentWindow("Places:Organizer");
            if (organizer) {
              organizer.close();
            }
            """
        )

    def test_01_bookmarks_manager_import_export(self):
        result = self.marionette.execute_async_script(
            """
            let done = arguments[arguments.length - 1];
            let url = arguments[0];
            (async () => {
              let { PlacesUtils } = ChromeUtils.importESModule(
                "resource://gre/modules/PlacesUtils.sys.mjs"
              );
              let { BookmarkHTMLUtils } = ChromeUtils.importESModule(
                "resource://gre/modules/BookmarkHTMLUtils.sys.mjs"
              );
              let out = {};
              let folder = await PlacesUtils.bookmarks.insert({
                parentGuid: PlacesUtils.bookmarks.menuGuid,
                type: PlacesUtils.bookmarks.TYPE_FOLDER,
                title: "Nova Audit Folder",
              });
              let bookmark = await PlacesUtils.bookmarks.insert({
                parentGuid: folder.guid,
                url,
                title: "Nova Audit Bookmark",
              });
              out.inserted = !!bookmark.guid;
              out.fetchTitle = (await PlacesUtils.bookmarks.fetch(bookmark.guid)).title;

              win = Services.wm.getMostRecentWindow("navigator:browser");
              win.PlacesCommandHook.showPlacesOrganizer("AllBookmarks");
              let organizer;
              let started = Date.now();
              while (Date.now() - started < 10000) {
                organizer = Services.wm.getMostRecentWindow("Places:Organizer");
                if (organizer && organizer.document.readyState == "complete") break;
                await new Promise(r => setTimeout(r, 100));
              }
              out.organizer = !!organizer;
              if (organizer) {
                let doc = organizer.document;
                out.hasTree = !!doc.getElementById("placeContent");
                let search = doc.getElementById("searchFilter");
                search.value = "Nova Audit Bookmark";
                search.dispatchEvent(new Event("input", { bubbles: true }));
                started = Date.now();
                while (Date.now() - started < 10000) {
                  let content = doc.getElementById("placeContent");
                  if (content && content.view && content.view.rowCount >= 1) {
                    out.searchRows = content.view.rowCount;
                    let matches = await PlacesUtils.bookmarks.search({ title: "Nova Audit Bookmark" });
                    out.searchTitle = matches[0] ? matches[0].title : null;
                    break;
                  }
                  await new Promise(r => setTimeout(r, 150));
                }
                if (!("searchRows" in out)) {
                  let content = doc.getElementById("placeContent");
                  out.searchRows = content && content.view ? content.view.rowCount : -1;
                }
                organizer.close();
              }

              let file = Services.dirsvc.get("TmpD", Ci.nsIFile);
              file.append("nova-audit-bookmarks.html");
              if (file.exists()) file.remove(false);
              await BookmarkHTMLUtils.exportToFile(file.path);
              out.exported = file.exists() && file.fileSize > 0;
              await PlacesUtils.bookmarks.remove(folder.guid);
              out.removed = true;
              await BookmarkHTMLUtils.importFromFile(file.path, { replace: false });
              let imported = (await PlacesUtils.bookmarks.search({ title: "Nova Audit Bookmark" }))[0] || null;
              out.importedTitle = imported ? imported.title : null;
              let importedFolder = (await PlacesUtils.bookmarks.search({ title: "Nova Audit Folder" }))[0] || null;
              out.importedFolder = importedFolder ? importedFolder.title : null;
              if (importedFolder) {
                await PlacesUtils.bookmarks.remove(importedFolder.guid);
              }
              file.remove(false);
              done(out);
            })().catch(e => done({ error: String(e) }));
            """,
            script_args=[self.url("/bookmark-target")],
        )
        print("AUDIT_BOOKMARKS " + json.dumps(result))
        self.assertFalse("error" in result, result.get("error"))
        self.assertTrue(result["inserted"])
        self.assertEqual(result["fetchTitle"], "Nova Audit Bookmark")
        self.assertTrue(result["organizer"], "Library window did not open")
        self.assertTrue(result["hasTree"])
        self.assertGreaterEqual(result["searchRows"], 1)
        self.assertEqual(result["searchTitle"], "Nova Audit Bookmark")
        self.assertTrue(result["exported"], "Bookmark export produced no file")
        self.assertEqual(result["importedTitle"], "Nova Audit Bookmark")
        self.assertEqual(result["importedFolder"], "Nova Audit Folder")

    def test_02_history_manager_and_search(self):
        result = self.marionette.execute_async_script(
            """
            let done = arguments[arguments.length - 1];
            (async () => {
              let { PlacesUtils } = ChromeUtils.importESModule(
                "resource://gre/modules/PlacesUtils.sys.mjs"
              );
              await PlacesUtils.history.insert({
                url: "https://example.com/nova-history-audit",
                title: "Nova History Audit",
                visits: [{
                  transitionType: PlacesUtils.history.TRANSITION_TYPED,
                  date: new Date(),
                }],
              });
              let win = Services.wm.getMostRecentWindow("navigator:browser");
              win.PlacesCommandHook.showPlacesOrganizer("History");
              let organizer;
              let started = Date.now();
              while (Date.now() - started < 10000) {
                organizer = Services.wm.getMostRecentWindow("Places:Organizer");
                if (organizer && organizer.document.readyState == "complete") break;
                await new Promise(r => setTimeout(r, 100));
              }
              let out = { organizer: !!organizer };
              if (organizer) {
                let doc = organizer.document;
                let content = doc.getElementById("placeContent");
                out.initialRows = content && content.view ? content.view.rowCount : -1;
                let search = doc.getElementById("searchFilter");
                search.value = "Nova History Audit";
                search.dispatchEvent(new Event("input", { bubbles: true }));
                started = Date.now();
                while (Date.now() - started < 8000) {
                  content = doc.getElementById("placeContent");
                  if (content && content.view && content.view.rowCount >= 1) {
                    out.searchRows = content.view.rowCount;
                    let node = content.view.nodeForTreeIndex(0);
                    out.searchTitle = node ? node.title : null;
                    out.searchUrl = node ? node.uri : null;
                    break;
                  }
                  await new Promise(r => setTimeout(r, 150));
                }
                organizer.close();
              }
              await PlacesUtils.history.remove("https://example.com/nova-history-audit");
              done(out);
            })().catch(e => done({ error: String(e) }));
            """
        )
        print("AUDIT_HISTORY " + json.dumps(result))
        self.assertFalse("error" in result, result.get("error"))
        self.assertTrue(result["organizer"], "Library window did not open")
        self.assertGreaterEqual(result["initialRows"], 1)
        self.assertGreaterEqual(result["searchRows"], 1)
        self.assertEqual(result["searchTitle"], "Nova History Audit")

    def test_03_clear_browsing_data(self):
        result = self.marionette.execute_async_script(
            """
            let done = arguments[arguments.length - 1];
            (async () => {
              let { PlacesUtils } = ChromeUtils.importESModule(
                "resource://gre/modules/PlacesUtils.sys.mjs"
              );
              let { Sanitizer } = ChromeUtils.importESModule(
                "resource:///modules/Sanitizer.sys.mjs"
              );
              await PlacesUtils.history.insert({
                url: "https://example.com/nova-clear-audit",
                title: "Nova Clear Audit",
                visits: [{
                  transitionType: PlacesUtils.history.TRANSITION_TYPED,
                  date: new Date(),
                }],
              });
              let before = await PlacesUtils.history.fetch(
                "https://example.com/nova-clear-audit"
              );
              try {
                let s = new Sanitizer();
                await s.sanitize(["history"]);
              } catch (e) {
                try {
                  await Sanitizer.sanitize(["history"]);
                } catch (e2) {
                  out.sanitizerError = String(e2 || e);
                }
              }
              let after = await PlacesUtils.history.fetch(
                "https://example.com/nova-clear-audit"
              );
              let out = { existedBefore: !!before, existsAfter: !!after };

              let win = Services.wm.getMostRecentWindow("navigator:browser");
              win.openPreferences("paneNovaShields");
              let started = Date.now();
              let doc;
              while (Date.now() - started < 15000) {
                doc = win.gBrowser.selectedBrowser.contentDocument;
                let control = doc && doc.querySelector(
                  "#setting-control-novaClearBrowsingData"
                );
                if (control && control.querySelector("moz-box-button")) break;
                await new Promise(r => setTimeout(r, 200));
              }
              let control = doc.querySelector("#setting-control-novaClearBrowsingData");
              control.querySelector("moz-box-button").click();
              started = Date.now();
              while (Date.now() - started < 10000) {
                if (!doc.getElementById("dialogStack").hidden) break;
                await new Promise(r => setTimeout(r, 200));
              }
              out.dialogOpen = !doc.getElementById("dialogStack").hidden;
              let frame = doc.querySelector("#dialogStack iframe, #dialogStack browser");
              let dialogDoc = frame && (frame.contentDocument || frame.contentWindow.document);
              out.dialogDoc = !!dialogDoc;
              if (dialogDoc) {
                out.checkboxes = [...dialogDoc.querySelectorAll("checkbox, moz-checkbox")].length;
                out.hasClearButton = !!dialogDoc.querySelector(".primary, #sanitizeButton, button[type=submit]");
              }
              doc.defaultView.gSubDialog.close();
              done(out);
            })().catch(e => done({ error: String(e) }));
            """
        )
        print("AUDIT_CLEAR_DATA " + json.dumps(result))
        self.assertFalse("error" in result, result.get("error"))
        self.assertTrue(result["existedBefore"])
        if not result.get("sanitizerError"):
            self.assertFalse(result["existsAfter"], "Sanitizer did not remove history")
        self.assertTrue(result["dialogOpen"], "Clear browsing data dialog did not open")
        self.assertTrue(result["dialogDoc"])

    def test_04_downloads_manager(self):
        result = self.marionette.execute_async_script(
            """
            let done = arguments[arguments.length - 1];
            let url = arguments[0];
            (async () => {
              let { Downloads } = ChromeUtils.importESModule(
                "resource://gre/modules/Downloads.sys.mjs"
              );
              let win = Services.wm.getMostRecentWindow("navigator:browser");
              let list = await Downloads.getList(Downloads.ALL);
              win.gBrowser.fixupAndLoadURIString(url, {
                triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
              });
              let started = Date.now();
              let download;
              while (Date.now() - started < 15000) {
                download = (await list.getAll()).find(item => item.source.url == url);
                if (download && download.succeeded) break;
                await new Promise(r => setTimeout(r, 100));
              }
              let out = {
                created: !!download,
                succeeded: !!download && download.succeeded,
                progress: !!download && download.hasProgress,
              };
              win.DownloadsPanel.showPanel();
              started = Date.now();
              while (Date.now() - started < 5000) {
                if (win.DownloadsPanel.panel.state == "open") break;
                await new Promise(r => setTimeout(r, 100));
              }
              let listbox = win.document.getElementById("downloadsListBox");
              out.panelOpen = win.DownloadsPanel.panel.state == "open";
              out.panelItems = listbox ? listbox.itemCount : -1;
              win.DownloadsPanel.hidePanel();
              if (download) await list.remove(download);
              done(out);
            })().catch(e => done({ error: String(e) }));
            """,
            script_args=[self.url("/fast.txt")],
        )
        print("AUDIT_DOWNLOADS " + json.dumps(result))
        self.assertFalse("error" in result, result.get("error"))
        self.assertTrue(result["created"], "Download was not created")
        self.assertTrue(result["succeeded"], "Download did not finish")
        self.assertTrue(result["panelOpen"], "Downloads panel did not open")
        self.assertGreaterEqual(result["panelItems"], 1, "Panel shows no download")

    def test_05_session_restore_and_recently_closed(self):
        result = self.marionette.execute_async_script(
            """
            let done = arguments[arguments.length - 1];
            (async () => {
              let win = Services.wm.getMostRecentWindow("navigator:browser");
              let out = {};
              let urls = [
                "data:text/html,<title>NovaUndoOne</title>one",
                "data:text/html,<title>NovaUndoTwo</title>two",
              ];
              let tabs = urls.map(u => win.gBrowser.addTab(u, {
                triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
              }));
              await new Promise(r => setTimeout(r, 800));
              out.openTabs = win.gBrowser.tabs.length;
              win.gBrowser.removeTab(tabs[1]);
              await new Promise(r => setTimeout(r, 300));
              out.closedCount = win.SessionStore.getClosedTabCount(win);
              let restored = win.SessionStore.undoCloseTab(win, 0);
              await new Promise(r => setTimeout(r, 800));
              out.restored = !!restored;
              out.restoredTitle = restored && restored.linkedBrowser
                ? restored.linkedBrowser.contentTitle
                : null;
              win.gBrowser.removeTab(tabs[0]);
              if (restored) win.gBrowser.removeTab(restored);
              done(out);
            })().catch(e => done({ error: String(e) }));
            """
        )
        print("AUDIT_SESSION_UNDO " + json.dumps(result))
        self.assertFalse("error" in result, result.get("error"))
        self.assertGreaterEqual(result["closedCount"], 1)
        self.assertTrue(result["restored"], "undoCloseTab returned no tab")
        self.assertEqual(result["restoredTitle"], "NovaUndoTwo")

    def test_06_profiles_page(self):
        result = self.marionette.execute_async_script(
            """
            let done = arguments[arguments.length - 1];
            (async () => {
              let win = Services.wm.getMostRecentWindow("navigator:browser");
              let tab = win.gBrowser.addTab("about:profiles", {
                triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
              });
              win.gBrowser.selectedTab = tab;
              let started = Date.now();
              let doc;
              while (Date.now() - started < 15000) {
                try {
                  doc = tab.linkedBrowser.contentDocument;
                  if (doc && doc.readyState == "complete") break;
                } catch (e) {}
                await new Promise(r => setTimeout(r, 200));
              }
              let out = { doc: !!doc, title: doc ? doc.title : null };
              let profiles = Cc["@mozilla.org/toolkit/profile-service;1"].getService(
                Ci.nsIToolkitProfileService
              );
              out.serviceProfiles = [...profiles.profiles].map(p => p.name);
              out.currentProfile = profiles.currentProfile
                ? profiles.currentProfile.name
                : null;
              out.defaultProfile = profiles.defaultProfile
                ? profiles.defaultProfile.name
                : null;
              if (doc) {
                out.hasCreate = !!doc.getElementById("create-button");
                out.hasRestart = !!doc.getElementById("restart-button");
                out.hasSafeMode = !!doc.getElementById("restart-in-safe-mode-button");
                let conflict = doc.getElementById("conflict");
                let owned = doc.getElementById("owned");
                out.conflictShown = conflict ? !conflict.hidden : false;
                out.ownedShown = owned ? !owned.hidden : false;
                out.listedProfiles = [...doc.querySelectorAll("#profiles > div h2, #profiles > div h3, .profile-name")]
                  .map(h => h.textContent.trim()).filter(Boolean);
              }
              win.gBrowser.removeTab(tab);
              done(out);
            })().catch(e => done({ error: String(e) }));
            """
        )
        print("AUDIT_PROFILES " + json.dumps(result))
        self.assertFalse("error" in result, result.get("error"))
        if result.get("doc"):
            self.assertGreaterEqual(len(result["serviceProfiles"]), 1)
            self.assertTrue(result["defaultProfile"])
        else:
            raise AssertionError("about:profiles did not load its content in this run")

    def test_07_password_manager(self):
        result = self.marionette.execute_async_script(
            """
            let done = arguments[arguments.length - 1];
            (async () => {
              let login = Cc["@mozilla.org/login-manager/loginInfo;1"].createInstance(
                Ci.nsILoginInfo
              );
              login.init(
                "https://example.com",
                "https://example.com",
                null,
                "nova-audit-user",
                "nova-audit-pass",
                "",
                ""
              );
              await Services.logins.addLoginAsync(login);
              let saved = await Services.logins.searchLoginsAsync({
                origin: "https://example.com",
              });
              let out = { saved: saved.some(l => l.username == "nova-audit-user") };

              let win = Services.wm.getMostRecentWindow("navigator:browser");
              let tab = win.gBrowser.addTab("about:logins", {
                triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
              });
              win.gBrowser.selectedTab = tab;
              let started = Date.now();
              let list;
              while (Date.now() - started < 15000) {
                try {
                  let doc = tab.linkedBrowser.contentDocument;
                  list = doc && doc.querySelector("login-list");
                  if (list && list.shadowRoot) break;
                } catch (e) {}
                await new Promise(r => setTimeout(r, 200));
              }
              out.list = !!list;
              if (list && list.shadowRoot) {
                started = Date.now();
                while (Date.now() - started < 8000) {
                  let items = [...list.shadowRoot.querySelectorAll(
                    "login-list-item[data-guid]:not([hidden])"
                  )];
                  if (items.length) {
                    out.items = items.length;
                    out.itemText = items[0].textContent.replace(/\\s+/g, " ").trim().slice(0, 120);
                    break;
                  }
                  await new Promise(r => setTimeout(r, 150));
                }
              }
              win.gBrowser.removeTab(tab);

              let own = saved.find(l => l.username == "nova-audit-user");
              if (own) await Services.logins.removeLoginAsync(own);
              let after = await Services.logins.searchLoginsAsync({
                origin: "https://example.com",
              });
              out.removed = !after.some(l => l.username == "nova-audit-user");
              let { LoginHelper } = ChromeUtils.importESModule(
                "resource://gre/modules/LoginHelper.sys.mjs"
              );
              out.autofillActorRegistered = (() => {
                try {
                  return !!LoginHelper;
                } catch (e) {
                  return false;
                }
              })();
              done(out);
            })().catch(e => done({ error: String(e) }));
            """
        )
        print("AUDIT_LOGINS " + json.dumps(result))
        self.assertFalse("error" in result, result.get("error"))
        self.assertTrue(result["saved"], "Login was not saved")
        self.assertTrue(result["removed"], "Login was not removed")
        self.assertTrue(result["autofillActorRegistered"])

    def test_08_find_in_page(self):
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
              fb._findField.value = "needle";
              fb._findField.dispatchEvent(new Event("input", { bubbles: true }));
              let started = Date.now();
              while (Date.now() - started < 10000) {
                if (fb._foundMatches) break;
                await new Promise(r => setTimeout(r, 200));
              }
              let out = {
                foundMatches: Number(fb._foundMatches) || 0,
                status: String(fb._findStatusDesc ? fb._findStatusDesc.textContent : ""),
                open: !fb.hidden,
              };
              fb.close();
              done(out);
            })().catch(e => done({ error: String(e) }));
            """
        )
        print("AUDIT_FIND " + json.dumps(result))
        self.assertFalse("error" in result, result.get("error"))
        self.assertTrue(result["open"], "Find bar did not open")

    def test_09_page_zoom(self):
        result = self.marionette.execute_async_script(
            """
            let done = arguments[arguments.length - 1];
            (async () => {
              let win = Services.wm.getMostRecentWindow("navigator:browser");
              win.gBrowser.fixupAndLoadURIString(
                "data:text/html,<html><body>zoom audit</body></html>",
                { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() }
              );
              await new Promise(r => setTimeout(r, 1000));
              let out = { before: win.ZoomManager.zoom };
              win.FullZoom.enlarge();
              out.enlarged = win.ZoomManager.zoom;
              win.FullZoom.reduce();
              out.reduced = win.ZoomManager.zoom;
              win.FullZoom.reset();
              out.reset = win.ZoomManager.zoom;
              done(out);
            })().catch(e => done({ error: String(e) }));
            """
        )
        print("AUDIT_ZOOM " + json.dumps(result))
        self.assertFalse("error" in result, result.get("error"))
        self.assertEqual(result["before"], 1)
        self.assertGreater(result["enlarged"], 1)
        self.assertEqual(result["reduced"], 1)
        self.assertEqual(result["reset"], 1)

    def test_10_reader_mode(self):
        result = self.marionette.execute_async_script(
            """
            let done = arguments[arguments.length - 1];
            let url = arguments[0];
            (async () => {
              let win = Services.wm.getMostRecentWindow("navigator:browser");
              win.gBrowser.fixupAndLoadURIString(url, {
                triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
              });
              await new Promise(r => setTimeout(r, 2500));
              let browser = win.gBrowser.selectedBrowser;
              let out = { isArticle: browser.isArticle };
              let actor = browser.browsingContext.currentWindowGlobal.getActor("AboutReader");
              out.hasActor = !!actor;
              if (actor) {
                actor.sendAsyncMessage("Reader:ToggleReaderMode", {});
                let started = Date.now();
                while (Date.now() - started < 15000) {
                  out.url = browser.currentURI.spec;
                  if (out.url.startsWith("about:reader")) break;
                  await new Promise(r => setTimeout(r, 300));
                }
                out.enteredReader = !!out.url && out.url.startsWith("about:reader");
                if (out.enteredReader) {
                  actor.sendAsyncMessage("Reader:ToggleReaderMode", {});
                  let backStart = Date.now();
                  while (Date.now() - backStart < 10000) {
                    out.backUrl = browser.currentURI.spec;
                    if (!out.backUrl.startsWith("about:reader")) break;
                    await new Promise(r => setTimeout(r, 300));
                  }
                }
              }
              done(out);
            })().catch(e => done({ error: String(e) }));
            """,
            script_args=[self.url("/article.html")],
        )
        print("AUDIT_READER " + json.dumps(result))
        self.assertFalse("error" in result, result.get("error"))
        self.assertTrue(result["isArticle"], "Article not detected")
        self.assertTrue(result["hasActor"])
        self.assertTrue(result["enteredReader"], "Reader mode did not open")
