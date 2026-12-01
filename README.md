# Integral | one

**Your workspace. On your computer.**

Integral One brings Apps, records and an AI coworker together in a personal desktop workspace. Organize work your way, use it without AI, or connect a local model or your preferred AI provider.

- **Local by default.** Your workspace files and records stay on your computer.
- **Works offline after setup.** Keep using your local workspace when the account service is unavailable.
- **One Integral account.** Simple signup today, with shared account identity planned for Integral Business.
- **Open source.** Apache-2.0, built on [Integral Core](https://github.com/V75inc/integral-core).

## Get started

Use the [official Integral One download page](https://onintegral.ai/one) for the current qualified installers and release notes. The source version 0.1.17 pins [Core 0.1.1 from production PyPI](https://pypi.org/project/integral-core/0.1.1/). A source/version pin is not itself an installer publication; the signed native candidate and public release are separate gates.

- **Apple Silicon Mac, macOS 14+:** the assisted Mac download is signed and notarized. Quit the existing app, keep your workspace backup, and follow the published replacement instructions. A previous persisted Core interpreter is migrated by the reviewed replacement path rather than silently reusing an older engine.
- **Windows x64:** explicitly labelled development previews are unsigned unless the release notes indicate otherwise. Do not disable OS protection; stable signed Windows distribution and clean-machine acceptance are separate gates.
- **Intel Mac and Linux:** see [platform readiness](docs/PLATFORM-READINESS.md) for supported scope.

The separately labelled standard Terminal bootstrap remains available from the [download page](https://onintegral.ai/one). It selects a complete qualified release in the requested channel; it does not install an assisted DMG or unsigned Windows preview. First-run setup and account sign-in need internet; local work can continue offline after activation.

See [installation and troubleshooting](docs/INSTALL.md), [automatic updates](docs/AUTO-UPDATES.md) and [GitHub Releases](https://github.com/V75inc/integral-one/releases).

### For contributors

`npm run setup` builds a cloned source checkout; it is **not** the desktop-user installer. See [developer setup](docs/DEVELOPMENT.md) for Node/Python/uv prerequisites and public account configuration. An Integral account is not required to build or contribute to the Apache source.

## Make it yours

Create an App to group related work, add a Track, then create your first record. AI setup is optional. [Getting started](docs/GETTING-STARTED.md) walks through the essentials.

Files and records stay local. If you choose a hosted AI provider, the prompts and context needed for that request are sent to that provider. Account signup for this gate uses Logto at https://auth.saas.apps.trueselph.com/oidc; local files stay local, and this tenant’s user list includes dev signups. See [accounts and offline access](docs/GETTING-STARTED.md#accounts-and-offline-access).

## Help and contribute

- [Getting started](docs/GETTING-STARTED.md) · [Troubleshooting](docs/TROUBLESHOOTING.md)
- [Report a problem](https://github.com/V75inc/integral-one/issues/new/choose) · [Security reporting](SECURITY.md)
- [Privacy](PRIVACY.md) · [Code signing policy](CODE_SIGNING.md)
- [Contribute](CONTRIBUTING.md) · [Developer setup](docs/DEVELOPMENT.md) · [Documentation](docs/README.md)

Integral One owns the desktop experience. Integral Core owns the shared platform, editor, graph and agent capabilities. Independent Apps can be open source or commercial; the future marketplace is not required to build an App. Integral Business remains private. Seamlessly upgrade to Integral Business when you scale is our intended direction; Business upgrade and data transfer are not available in this preview.

## License

[Apache-2.0](LICENSE). Existing attribution and third-party terms are preserved in [NOTICE](NOTICE) and [LICENSING.md](LICENSING.md). See [source provenance](docs/SOURCE-PROVENANCE.json) for the pinned development artifacts used by this preview.
