/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* Pre-paint boot markers. Runs before the stylesheet so the first frame
 * already uses the right theme and motion state instead of flashing.
 * Chrome code that can reach this window before load may set
 * window.NovaHomeBoot = { private, ui_scale, animation: { fade, duration } };
 * ?private=1 is honored as well. */
(() => {
  try {
    document.documentElement.dataset.novaMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches
      ? "reduced"
      : "full";
  } catch {
    // No media queries: the stylesheet media defaults still apply.
  }
  try {
    if (new URLSearchParams(location.search).get("private") === "1") {
      document.documentElement.dataset.private = "true";
    }
  } catch {
    // Unparseable location: keep the normal theme.
  }
  const boot = window.NovaHomeBoot;
  if (!boot || typeof boot !== "object") {
    return;
  }
  try {
    if (boot.private === true) {
      document.documentElement.dataset.private = "true";
    }
    const motion = boot.animation;
    const duration = Number(motion && motion.duration) || 0;
    if (motion && motion.fade && duration > 0) {
      document.documentElement.style.setProperty(
        "--home-fade-duration",
        `${duration}ms`
      );
      document.documentElement.classList.add("home-fade");
    }
    const scale = Number(boot.ui_scale);
    if (Number.isFinite(scale) && scale > 0) {
      document.documentElement.style.setProperty("--ui-scale", String(scale));
    }
  } catch {
    // Malformed boot config: the page keeps its static appearance.
  }
})();
