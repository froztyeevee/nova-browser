# Nova Web Browser: Firefox-based edition

Source code for the Firefox-based edition of Nova, built on Mozilla's Gecko engine.

This folder holds everything Nova changes in Firefox ESR 153.10.0. Mozilla's own source is not copied here. Get it from [mozilla-firefox/firefox](https://github.com/mozilla-firefox/firefox), at the commit named in `UPSTREAM_COMMIT`.

| Path | Contents |
|---|---|
| `nova.patch` | Nova's changes to existing Firefox files |
| `new-files/` | Files that Nova adds, in the same folder layout as Firefox |
| `mozconfig` | Build settings |
| `apply.sh` | Puts the pieces together |

## Get the full source

Run these in Git Bash or the MozillaBuild shell, in the folder that contains `gecko/`:

```sh
git init firefox
cd firefox
git config core.autocrlf false
git fetch --depth 1 https://github.com/mozilla-firefox/firefox.git 141caa0ef325921f1ce0eaec6063d2fd9761110d
git checkout FETCH_HEAD
cd ..
sh gecko/apply.sh firefox
```

## Build on Windows

Set up your computer with Mozilla's [Windows build guide](https://firefox-source-docs.mozilla.org/setup/windows_build.html). Then run this in the `firefox` folder:

```sh
./mach build
./mach run
```

## License

[Mozilla Public License 2.0](LICENSE). Some files carry their own license notice, which applies to those files.

Nova is an independent project and is not affiliated with Mozilla. Firefox is a trademark of the Mozilla Foundation.
