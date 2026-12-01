# Install Integral One

**For desktop users. No Git, Node.js, Python or package manager required.**

Use the [official Integral One download page](https://onintegral.ai/one) for the latest published installer availability and channel labels. The source version 0.1.17 pins production [Integral Core 0.1.1](https://pypi.org/project/integral-core/0.1.1/); native installer publication and signed acceptance remain separate. `npm run setup` is contributor setup, not a user installer.

## macOS — Apple Silicon, macOS 14 or newer

Quit Integral One, retain a current workspace backup and download the signed, notarized assisted Mac disk image from the download page. Open the image, drag **Integral One** to **Applications**, eject the image, then open Integral One. Do not remove the old data directory. If a previous Core upgrade retained a different interpreter, the reviewed replacement path adopts the exact selected wheel with a cold backup and verifies the installation/account identity before normal boot. See [installer migration](INSTALLER-RELEASE.md#persisted-core-interpreter-on-replacement).

The separately labelled standard Terminal bootstrap is pinned to the complete 0.1.13 distribution and selects a complete release in its requested channel:

```sh
curl -fsSL https://github.com/V75inc/integral-one/releases/download/v0.1.13/install.sh | /bin/bash -s -- --channel development
```

It does not select the assisted DMG channel. The bootstrap verifies publisher and checksum, makes no security-setting changes, and installs for the OS account. Intel Mac coverage is listed in [platform readiness](PLATFORM-READINESS.md).

## Windows — x64 development preview

Use the Windows link explicitly labelled development preview on the download page. The unsigned preview is not equivalent to a signed stable Windows installer; keep OS protections enabled. A complete Authenticode-signed standard distribution and independent interactive clean-machine acceptance remain separate gates. Do not use the stable Terminal/PowerShell bootstrap for an unsigned preview. Windows ARM64 and Linux are not qualified desktop installer targets.

## Finish in the app

Choose **Sign up** or **Sign in**, then complete email verification or your social provider's prompts. Everything else is prepared automatically. First-time setup needs internet and may take several minutes. The startup window shows download/setup progress, and reopening resumes completed downloads. No separate runtime installation or activation step is needed. Local work continues offline after setup.

Your files and records stay on your computer. Hosted AI requests send the necessary prompts/context to your selected provider. Account sign-in goes to the configured Logto service.

## Prefer a download button?

Use the [official download page](https://onintegral.ai/one) and select the signed Mac installer, or use the separately labelled standard bootstrap above. You may download and inspect `install.sh` before running it. No release asset should ask you to disable OS security protections.

Read [Privacy](../PRIVACY.md) and the [Code signing policy](../CODE_SIGNING.md).
SignPath Foundation signing is being investigated; no approval is claimed.

## If installation stops

- **No release available:** check the selected channel and your connection. The standard development bootstrap needs `--channel development`; assisted previews and unsigned installers are not complete standard releases.
- **Quit Integral One:** close the running app and repeat the command.
- **Checksum or signature failure:** stop and [report the problem](https://github.com/V75inc/integral-one/issues/new/choose). Nothing should require bypassing the check.
- **Existing installation needs recovery:** keep the data directory and contact a maintainer. Do not delete records or encryption keys to reinstall.

The bootstrap replaces application files only. It does not provide a workspace backup; keep a consistent backup before updates. See [getting started](GETTING-STARTED.md), [troubleshooting](TROUBLESHOOTING.md) and [data compatibility](DATA-COMPATIBILITY.md).

## Development release candidates

The development channel uses TestPyPI Core releases and complete GitHub prereleases; the stable Core policy selects only production PyPI final releases. The standard bootstrap above can inspect availability with `--check` without installing anything. Assisted Mac and Windows development previews are direct downloads, not standard channel manifests. Both channels require publisher and checksum verification; a development channel does not bypass signing. Installed apps check their configured update channel and offer **Help → Check for Updates…**. Download and restart require your approval.
