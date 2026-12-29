/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_task(async function test_sidebar_search_submits_to_urlbar() {
  const win = await BrowserTestUtils.openNewBrowserWindow();
  try {
    await SidebarTestUtils.ensureLauncherVisible(win);
    const sidebar = win.document.querySelector("sidebar-main");
    await sidebar.updateComplete;

    const form = sidebar.shadowRoot.querySelector(".nova-sidebar-search");
    ok(form, "The sidebar search form is present.");
    const input = form.querySelector("input");

    const originalHandleCommand = win.gURLBar.handleCommand;
    let submittedValue;
    win.gURLBar.handleCommand = function () {
      submittedValue = this.value;
    };

    input.value = "nova search test";
    form.requestSubmit();

    is(
      submittedValue,
      "nova search test",
      "Search is submitted to the URL bar."
    );
    is(
      input.value,
      "",
      "The sidebar search field is cleared after submission."
    );
    win.gURLBar.handleCommand = originalHandleCommand;
  } finally {
    await BrowserTestUtils.closeWindow(win);
  }
});
