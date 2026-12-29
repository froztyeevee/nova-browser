/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Module entry for Nova Home. The page's own scripts are classic scripts, so
 * the validated theme core is exposed on the window for home.js. */
import * as NovaTheme from "./nova-theme-core.mjs";

window.NovaTheme = NovaTheme;
