# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

## Nova settings: sidebar entries and page headers

nova-qr-sharing-heading = Sharing
nova-qr-sharing-description = QR codes are generated locally. The toolbar button can be pinned, removed, or rearranged from Customize Toolbar.
nova-qr-context-menu-setting =
    .label = Show QR code in context menus
nova-qr-toolbar-setting =
    .label = Show QR code toolbar button
nova-qr-logo-setting =
    .label = Include Nova logo in QR codes
nova-qr-sensitive-setting =
    .label = Warn before sharing URLs with sensitive-looking parameters
nova-qr-reset-settings =
    .label = Reset QR code sharing settings

pane-bitwarden-title = Bitwarden
    .title = Bitwarden

nova-bitwarden-header =
    .heading = Bitwarden
    .description = Use the official Bitwarden extension or learn about the unavailable native integration.

nova-bitwarden-overview-group =
    .label = Official Bitwarden extension

nova-bitwarden-status-checking = Checking whether the official extension is installed.
nova-bitwarden-status-not-installed = The official Bitwarden extension is not installed.
nova-bitwarden-status-disabled = The official Bitwarden extension is installed but disabled.
nova-bitwarden-status-installed = The official Bitwarden extension is installed and enabled. Vault lock and account state remain managed by Bitwarden.
nova-bitwarden-status-unavailable = Extension status is unavailable.

nova-bitwarden-install-extension =
    .label = Get Bitwarden from Mozilla Add-ons
    .description = Opens the official Firefox-compatible Bitwarden extension listing. Installation and updates remain under Gecko’s extension security checks.

nova-bitwarden-manage-passwords =
    .label = Open Firefox Password Manager
    .description = Manage logins stored by Gecko, separately from Bitwarden.

nova-bitwarden-native-group =
    .label = Native Bitwarden CLI

nova-bitwarden-native-unavailable =
    .message = Native Bitwarden CLI integration is unavailable in this Gecko build. The Rust bridge is not linked, and this build has no secure CLI signature-verification or authentication-handoff adapter. No CLI is detected or executed here.

nova-bitwarden-cli-docs =
    .label = Read official Bitwarden CLI documentation

pane-nova-shields-title = Nova Shields
    .title = Nova Shields
pane-nova-performance-title = Nova Performance
    .title = Nova Performance
nova-shields-header =
    .heading = Nova Shields
    .description = Control the protections Nova applies while you browse.

nova-performance-header =
    .heading = Nova Performance
    .description = Manage tab resources, process limits and graphics acceleration.

## Nova Shields

nova-shields-protections-group =
    .label = Protections

nova-shields-etp-mode =
    .label = Tracking protection level
    .description = Applies a preset of tracking, cookie and fingerprinting protections.

nova-shields-etp-standard =
    .label = Standard
    .description = Balanced protection that keeps most sites working.
nova-shields-etp-strict =
    .label = Strict
    .description = Blocks more trackers, which can break some sites.
nova-shields-etp-custom =
    .label = Custom
    .description = Individual protections follow your own changes.

nova-shields-etp-customize =
    .label = Open advanced tracking protection settings

nova-shields-cookie-behavior =
    .label = Cookies and site data
    .description = How websites may store and read cookies.

nova-shields-cookie-accept = Allow all cookies
nova-shields-cookie-isolate = Isolate cross-site cookies
nova-shields-cookie-block-cross-site = Block cross-site cookies
nova-shields-cookie-block-unvisited = Block cookies from unvisited websites
nova-shields-cookie-block-all-cross-site = Block all cross-site cookies
nova-shields-cookie-block-all = Block all cookies

nova-shields-https-only =
    .label = HTTPS-Only mode
    .description = Upgrade all connections to HTTPS and warn before loading insecure pages.
nova-shields-https-only-pbm =
    .label = HTTPS-Only mode in private windows

nova-shields-doh-mode =
    .label = DNS over HTTPS
    .description = Resolve domain names through an encrypted connection.
nova-shields-doh-off = Off
nova-shields-doh-fallback = Increased protection (fall back if needed)
nova-shields-doh-only = Max protection (DoH only)
nova-shields-doh-uri =
    .label = Resolver URL
    .description = Leave empty to use the default resolver.

nova-shields-rfp =
    .label = Resist fingerprinting
    .description = Strict anti-fingerprinting mode that can break some sites.
nova-shields-popups =
    .label = Block pop-up windows

nova-shields-safety-group =
    .label = Safe browsing and downloads

nova-shields-safebrowsing-malware =
    .label = Block dangerous content and malware
nova-shields-safebrowsing-phishing =
    .label = Block deceptive content and phishing
nova-shields-safebrowsing-downloads-group =
    .label = Download protection
nova-shields-safebrowsing-downloads =
    .label = Check downloads for dangerous content
nova-shields-safebrowsing-unwanted =
    .label = Block potentially unwanted software
nova-shields-safebrowsing-uncommon =
    .label = Block uncommon downloads

nova-shields-actions-group =
    .label = Site data and exceptions

nova-shields-manage-exceptions =
    .label = Manage tracking protection exceptions
    .description = Review sites where tracking protection is turned off.

nova-shields-clear-data =
    .label = Clear browsing data
    .description = Open the dialog for clearing history, cookies, cache and site data.

nova-shields-engine-unavailable =
    .message = The Nova Shields engine is not available in this build because its backend is not linked. Ad blocking, filter lists and Nova per-site shield rules are unavailable; the protections above use Gecko’s built-in tracking protection.

nova-shields-reset-group =
    .label = Reset

nova-shields-reset-button =
    .label = Reset Nova Shields settings to defaults

## Nova Performance

nova-performance-tabs-group =
    .label = Tab resources

nova-performance-unload-on-low-memory =
    .label = Unload tabs when memory is low
    .description = Discard inactive tabs to free memory. Discarded tabs reload when selected.

nova-performance-unload-timeout =
    .label = Minimum inactive time before unloading (minutes)
    .description = Tabs inactive for less time are kept loaded.

nova-performance-processes-group =
    .label = Processes and hardware

nova-performance-content-processes =
    .label = Content process limit
    .description = Additional content processes can improve performance with many tabs but use more memory. Takes effect after restarting Nova.

nova-performance-system-info-heading =
    .label = Current system usage

# Variables:
#   $memory (string) - Memory used by all Nova processes, in megabytes.
#   $processes (string) - Number of running Nova processes.
nova-performance-process-usage = Using { $memory } MB across { $processes } processes.
# Variables:
#   $compositor (string) - Name of the active compositing backend, such as WebRender.
nova-performance-compositor = Compositing backend: { $compositor }
nova-performance-acceleration-enabled = Hardware acceleration is enabled.
nova-performance-acceleration-disabled = Hardware acceleration is disabled or unavailable.
# Variables:
#   $gpu (string) - Name of the graphics adapter.
nova-performance-gpu = Graphics device: { $gpu }
nova-performance-system-info-unavailable = System usage information is unavailable.
nova-performance-refresh-button = Refresh

nova-performance-open-support =
    .label = Open troubleshooting information
    .description = Full graphics and process details in about:support.

nova-performance-unavailable =
    .message = Memory Saver and Energy Saver are not available in this build because this Gecko tree has no backend preferences for them. Gaming Mode and Nova Boost are not available because their backends are not linked.

nova-performance-reset-group =
    .label = Reset

nova-performance-reset-button =
    .label = Reset Nova Performance settings to defaults

## About Nova

nova-about-build-group =
    .label = Build information

# Variables:
#   $name (string) - Product name reported by the application.
nova-about-product =
    .label = Product
    .description = { $name }
# Variables:
#   $version (string) - Application version.
nova-about-version =
    .label = Version
    .description = { $version }
# Variables:
#   $channel (string) - Update channel the build belongs to.
nova-about-channel =
    .label = Update channel
    .description = { $channel }
# Variables:
#   $buildId (string) - Application build identifier.
nova-about-build-id =
    .label = Build ID
    .description = { $buildId }
# Variables:
#   $os (string) - Operating system name and version.
nova-about-os =
    .label = Operating system
    .description = { $os }
# Variables:
#   $abi (string) - ABI the application was built for.
nova-about-cpu-64 =
    .label = Processor
    .description = { $abi } (64-bit)
# Variables:
#   $abi (string) - ABI the application was built for.
nova-about-cpu-32 =
    .label = Processor
    .description = { $abi } (32-bit)

nova-about-links-group =
    .label = Support

nova-about-support-link =
    .label = Nova support and updates
    .description = Visit the Nova website for help, release notes and updates.

nova-about-troubleshooting-link =
    .label = Troubleshooting information
    .description = Open about:support for build, graphics and profile details.

nova-about-update-unavailable =
    .message = This build does not include an updater, so update checks are not available here.
