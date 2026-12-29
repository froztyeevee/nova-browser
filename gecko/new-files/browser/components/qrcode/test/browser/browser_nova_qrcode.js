/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

add_task(async function test_nova_qrcode_validation_and_worker_output() {
  const { NovaQRCode } = ChromeUtils.importESModule(
    "chrome://browser/content/nova/nova-qrcode.sys.mjs"
  );
  const { QRCodeGenerator } = ChromeUtils.importESModule(
    "moz-src:///browser/components/qrcode/QRCodeGenerator.sys.mjs"
  );

  Assert.equal(
    NovaQRCode.getShareableURL(
      "https://example.com/a path?view=1#section"
    ),
    "https://example.com/a%20path?view=1#section",
    "HTTP URL components are preserved and normalized"
  );
  for (const url of [
    "javascript:alert(1)",
    "data:text/plain,private",
    "file:///C:/private.txt",
    "chrome://browser/content/",
    "https://user:pass@example.com/",
    `https://example.com/${"a".repeat(3000)}`,
  ]) {
    Assert.equal(NovaQRCode.getShareableURL(url), null, `${url} is rejected`);
  }

  const plainPNG = await QRCodeGenerator.generateQRCode(
    "https://example.com/nova-qr?source=local#test",
    false
  );
  Assert.ok(
    plainPNG.startsWith("data:image/png;base64,"),
    "The worker returns a local PNG data URI"
  );

  const brandedPNG = await QRCodeGenerator.generateQRCode(
    "https://example.com/nova-brand",
    true,
    "chrome://browser/content/nova/brand/nova-logo.png"
  );
  Assert.ok(
    brandedPNG.startsWith("data:image/png;base64,"),
    "The Nova logo path is supported by Gecko's existing worker"
  );

  await delayedStartupPromise;
  const widget = CustomizableUI.getWidget("nova-qr-button");
  Assert.ok(widget, "Nova QR button is registered with CustomizableUI");
  const widgetNode = widget.forWindow(window).node;
  Assert.ok(widgetNode, "Nova QR button has a native node");
  Assert.equal(
    CustomizableUI.getPlacementOfWidget("nova-qr-button").area,
    CustomizableUI.AREA_NAVBAR,
    "Nova QR button starts in the native navigation toolbar"
  );
  Services.prefs.setBoolPref("browser.nova.qrcode.toolbar_enabled", false);
  Assert.ok(widgetNode.hidden, "Toolbar preference hides the button");
  Services.prefs.setBoolPref("browser.nova.qrcode.toolbar_enabled", true);
  Assert.ok(!widgetNode.hidden, "Toolbar preference restores the button");

  const targetURL = "https://example.com/nova?view=qr#sharing";
  const browser = gBrowser.selectedBrowser;
  const dialogManager = gBrowser
    .getTabDialogBox(browser)
    .getTabDialogManager();
  Assert.ok(
    await NovaQRCode.open(window, targetURL),
    "Nova QR popup opens after local generation"
  );
  await BrowserTestUtils.waitForCondition(
    () => dialogManager._dialogs.length,
    "Waiting for Nova QR subdialog"
  );
  const dialog = dialogManager._dialogs[0];
  await dialog._dialogReady;
  const dialogDocument = dialog._frame.contentDocument;
  Assert.ok(
    dialogDocument.documentElement.hasAttribute("nova"),
    "Native QR dialog receives Nova styling"
  );
  Assert.equal(
    dialogDocument.getElementById("qrcode-url").textContent,
    targetURL,
    "The complete approved URL is displayed"
  );
  Assert.ok(
    !dialogDocument.getElementById("copy-link-button").hidden,
    "Nova exposes a separate Copy Link action"
  );
  Assert.equal(
    dialogDocument.getElementById("copy-button").getAttribute("data-l10n-id"),
    "nova-qrcode-copy-button",
    "Nova labels image copying explicitly"
  );
  Assert.equal(
    dialogDocument
      .querySelector("#dialog-header h2")
      .getAttribute("data-l10n-id"),
    "nova-qrcode-dialog-title",
    "Nova uses its own dialog title"
  );
  dialog._frame.contentWindow.close();
});
