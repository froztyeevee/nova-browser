# Security policy

## Supported versions

Nova is in beta. Security fixes are made for the newest release only.

| Version | Supported |
|---|---|
| 0.2.4 | Yes |
| 0.2.3 and older | No. Install the [current version](https://nova.carlss0n.com/downloads.html). |

## Report a vulnerability

**Do not open a public issue for a security problem.**

[Report it privately on GitHub](https://github.com/froztyeevee/nova-browser/security/advisories/new). You need a GitHub account, and the report is not public.

Please include:

- your Nova version and edition (Chrome-based or Firefox-based)
- your Windows version
- the steps to reproduce the problem
- what an attacker could do with it
- whether it needs a web page, a downloaded file or access to the computer

Do not include real passwords, tokens, VPN configurations or other people's data.

## What happens next

Nova is maintained by an independent developer, so response times vary. Please keep the details private until a fix is available, or until you have agreed on a publication date with the developer.

There is no paid bug bounty.

## What to report

Examples of problems in Nova itself:

- a web page gaining access to Nova's settings or other privileged features
- a way around update signature checks, or a flaw in the installer
- saved tokens, keys or private browsing data being exposed
- a security problem on nova.carlss0n.com

Problems in the underlying browser engines, WebView2 and Gecko, should go to Microsoft or Mozilla. If you are not sure where a problem belongs, report it here.

Test only on your own devices and data. Do not disrupt the Nova website or update server.
