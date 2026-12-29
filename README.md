# Nova Web Browser

A privacy-focused browser for Windows, built for gamers and designed for everyone.

[Website](https://nova.carlss0n.com/) · [Download](https://nova.carlss0n.com/downloads.html) · [Release notes](https://nova.carlss0n.com/release-notes.html) · [FAQ](https://nova.carlss0n.com/faq.html)

> **Beta:** Nova is test software. Some features are experimental, and some may not work in both editions.

## Two editions, one installer

- **Chrome-based:** uses Microsoft Edge WebView2, the same underlying technology as Chrome and Edge.
- **Firefox-based:** an early beta built on Mozilla's Gecko engine.

## What Nova offers

- **Nova Shields:** built-in ad and tracker blocking.
- **Privacy:** no Nova account and no Nova telemetry.
- **Gaming Mode:** suspends background tabs to free up resources.
- **Optional AI tools:** off until you turn them on.

Nova can import and store VPN profiles, but it **does not include a working VPN connection**. See [all features](https://nova.carlss0n.com/features.html) for details and limits.

## Install

You need 64-bit Windows 10 (version 1809 or newer) or Windows 11, and about 1.5 GB of free disk space.

1. Get the installer from the [downloads page](https://nova.carlss0n.com/downloads.html).
2. Compare its SHA-256 fingerprint with the one on that page. In PowerShell, run this in the folder you downloaded it to:

   ```powershell
   Get-FileHash .\NovaSetup-0.2.7-x64.exe -Algorithm SHA256
   ```

3. Run the installer and choose an edition.

The beta is self-signed, so Windows may warn that the publisher is not recognized. If the fingerprint does not match, do not run the file.

**Already have Nova 0.2.3 or older?** Run the new installer once. Later updates can then arrive through Nova.

## Source code

The source code for the Firefox-based edition (version 0.2.7) is in [`gecko/`](gecko/README.md). The Chrome-based edition has not been added yet.

## Help and contact

- **Bugs:** [open an issue](https://github.com/froztyeevee/nova-browser/issues) with your Windows version, Nova version, edition and the steps to reproduce the problem.
- **Security problems:** follow [SECURITY.md](SECURITY.md). Do not open a public issue.

Issues are public. Never include passwords, API tokens, VPN configurations or personal data.

## License

Nova is licensed under the [Mozilla Public License 2.0](LICENSE). Third-party components keep their own licenses.

Nova is an independent project. It is not affiliated with Google, Microsoft or Mozilla.
