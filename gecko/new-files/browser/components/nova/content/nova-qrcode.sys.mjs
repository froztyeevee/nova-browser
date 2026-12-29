/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const lazy = {};

ChromeUtils.defineESModuleGetters(lazy, {
  QRCodeGenerator:
    "moz-src:///browser/components/qrcode/QRCodeGenerator.sys.mjs",
});

export const NovaQRCode = {
  getShareableURL(value) {
    try {
      const uri = Services.io.newURI(value);
      if (
        !["http", "https"].includes(uri.scheme) ||
        !uri.host ||
        uri.userPass
      ) {
        return null;
      }
      if (new TextEncoder().encode(uri.spec).length > 2953) {
        return null;
      }
      return uri.spec;
    } catch {
      return null;
    }
  },

  async open(win, value = win.gBrowser.selectedBrowser.currentURI.spec) {
    const url = this.getShareableURL(value);
    if (!url) {
      Services.prompt.alert(
        win,
        "Create QR Code for This Site",
        "This address cannot be encoded as a QR code."
      );
      return false;
    }

    if (Services.prefs.getBoolPref("browser.nova.qrcode.warn_sensitive", true)) {
      const parsedURL = new URL(url);
      const parameters = [
        ...parsedURL.searchParams.keys(),
        ...new URLSearchParams(parsedURL.hash.slice(1)).keys(),
      ];
      if (
        parameters.some(name =>
          /token|secret|session|auth|password|api[_-]?key|access[_-]?key|code/i.test(
            name
          )
        ) &&
        !Services.prompt.confirm(
          win,
          "Create QR Code for This Site",
          "This address may contain sensitive information. Share it anyway?"
        )
      ) {
        return false;
      }
    }

    let qrCodeDataURI;
    try {
      const includeLogo = Services.prefs.getBoolPref(
        "browser.nova.qrcode.embed_logo",
        false
      );
      qrCodeDataURI = await lazy.QRCodeGenerator.generateQRCode(
        url,
        includeLogo,
        includeLogo
          ? "chrome://browser/content/nova/brand/nova-logo.png"
          : null
      );
    } catch (error) {
      console.error("Nova QR code generation failed:", error);
    }

    const browser = win.gBrowser.selectedBrowser;
    win.gBrowser
      .getTabDialogBox(browser)
      .open(
        "chrome://browser/content/qrcode/qrcode-dialog.html",
        { features: "resizable=no", allowDuplicateDialogs: false },
        { url, qrCodeDataURI, nova: true }
      );
    return !!qrCodeDataURI;
  },
};
