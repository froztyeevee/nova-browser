/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { PrivateBrowsingUtils } from "resource://gre/modules/PrivateBrowsingUtils.sys.mjs";

export class NovaHomeChild extends JSWindowActorChild {
  handleEvent(event) {
    if (event.type === "DOMContentLoaded") {
      this.#attach();
    }
  }

  #attach() {
    let window = this.contentWindow;
    let api = window ? Cu.waiveXrays(window).NovaHome : null;
    if (!api || api.novaActorAttached) {
      return;
    }
    api.novaActorAttached = true;
    api.onMessage = message => {
      this.sendAsyncMessage("NovaHome:PageMessage", message);
    };
    this.sendAsyncMessage("NovaHome:Init", {
      private: PrivateBrowsingUtils.isContentWindowPrivate(window),
    });
  }

  receiveMessage(message) {
    let window = this.contentWindow;
    let api = window ? Cu.waiveXrays(window).NovaHome : null;
    if (!api) {
      return;
    }
    let data = message.data || {};
    switch (message.name) {
      case "NovaHome:Config":
        api.setConfig(Cu.cloneInto(data.config || {}, window));
        break;
      case "NovaHome:Suggestions":
        api.setSuggestions(data);
        break;
      case "NovaHome:Stats":
        api.setStats(data.stats);
        break;
      case "NovaHome:Dashboard":
        api.showDashboard(data.payload);
        break;
    }
  }
}
