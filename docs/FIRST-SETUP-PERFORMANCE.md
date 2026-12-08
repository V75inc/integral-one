# First-setup performance qualification

## Local measurements (2026-12-07, macOS arm64)

A copy of the currently installed One package's verified bundled Core 0.1.1
wheel and uv was used with fresh task-owned uv caches and managed Python
directories. No existing workspace, account state, provider credential,
installer or runtime was changed.

| Measurement | Result |
|---|---:|
| Cold tool preparation, initial measurement | 13.38 s |
| Warm tool invocation, initial measurement | 0.57 s |
| Cold verified `prepareBundledCore` help-only command | 12.00 s |
| Warm verified helper | 0.64 s |
| Remaining wait after simulated 10-second account interaction | 2.00 s |
| Fresh desktop workspace start after tool prewarm, through ready descriptor | 33.67 s |
| Database setup marker | 1.34 s after startup |
| Workspace startup marker | 5.77 s after startup |

The initial measurement included successful installation of 129 packages, but
the CLI does not support `--version`; it exited after printing command usage.
The second cold measurement used the actual proposed `--help` code path and
succeeded. The account interaction was only a simulated delay, not a real login
or authentication benchmark.

The expanded uv cache occupied about 984 MiB and managed Python about 71 MiB.
The separate database helper was about 34 MiB; the empty synthetic PostgreSQL
data directory was about 45 MiB. These are observed expanded disk footprints,
not download byte counts. Temporary data was isolated and the synthetic server
and database stopped normally after the readiness check.

## Narrow improvement

- The fresh packaged One host begins verified help-only tool preparation while
  its account gate runs. The existing single-instance lock is held, no Core home
  or runtime-update store exists, and alternate commands or paths are excluded.
  The helper accepts no workspace address or home and cannot start a server.
- Account setup still gates actual workspace startup. Any prewarm is awaited
  before the normal Core start, so there are no competing setup commands. On
  failure, the ordinary verified setup/retry path remains available. Closing or
  cancelling onboarding terminates the outstanding helper.
- The existing bundle integrity verification still runs before preparation and
  ordinary startup. A Core ready descriptor is separately checked against its
  live deployment capabilities before the fourth stage completes.
- The progress indicator is determinate in **completed stages**, not bytes or
  estimated elapsed time. Unknown download totals do not manufacture progress.
  A retry resets the stage count and a failed setup hides the active bar.

The local cold measurement suggests roughly 10 seconds of dependency work can
be overlapped with a 10-second sign-in interaction under these conditions. This
reduces perceived serial wait, not dependency download size or storage usage.
Different network speeds and hosts require their own measurements.

## Follow-up release options

A signed, platform-specific relocatable runtime could reduce first-start
network dependency by baking the reviewed Python, wheel dependencies and
database helper into the installer or a separately verified payload. However,
this moves hundreds of megabytes into download/artifact size and increases
platform, licensing, native-library, signing, integrity, patching and rollback
requirements. Do not ship a copied developer environment or silently drop
dependencies. Qualify an immutable, reproducible per-platform artifact with
exact dependency hashes, cold offline boot, installed size, native libraries,
and upgrade/rollback checks before changing the installation model.

A second avenue is measuring the remaining approximately 28-second cold
workspace boot, including database/storage provisioning, API and event-worker
readiness, on clean Mac and Windows installations. Optimize proven expensive
operations only; do not defer integrity, storage migration, account, or actual
worker/readiness gates simply to make the first screen appear sooner.

This source-only reconciliation targets the current Integral One 0.1.17 /
published Core 0.1.1 baseline, preserving the release and existing desktop-host
0.1.7-dev.20 artifact pins byte-for-byte. The measured 0.1.1 copied local
artifact was a separate disposable runtime baseline; the original source
implementation was drafted against RC66. The reconciliation retains the
selected-Core-version check in both host boot paths.

### Reconciled source qualification (2026-12-08, macOS arm64)

Node 24.23.0 ran 70 desktop-host tests and 291 application JavaScript tests
(successful, 3 skipped), plus 23 Python tests (2 skipped). The account renderer
build and the distribution integrity check also succeeded. In addition to the
existing synthetic reinstall and recovery fixtures, the actual reconciled
host source was run with a verified copy of the installed 0.1.1 bundled wheel/uv
and fresh task-owned caches and workspace paths. The help-only preparation
completed in 13.25 seconds cold and 0.69 seconds warm. Real Core startup
after prewarm reached the database stage at 1.38s, workspace stage at 6.50s,
readiness check at 49.09s and completed stage 4/4 only after the readiness
response at 49.14s. The exact expected Core version 0.1.1 and owned runtime
were verified; the isolated instance stopped normally. Existing installations
and actual customer/account records were not used.

These measurements show actual source behavior with a disposable local
runtime, not a signed installer replacement or live provider login. The
different cold runtime duration reinforces the case for determinate work
stages rather than promised elapsed-time percentages.

### Cross-platform qualification follow-up

The first draft cloud run failed on Windows because a mocked fixture used
POSIX-only path suffix matching, not because an actual installed Windows
workspace had been tested. This has been corrected and the regression
now exercises both Windows and POSIX path joining semantics locally.
The Linux and macOS jobs passed the source/runtime stages and correctly
failed immutable host-package inspection: source differs from the existing
dev.20 tarball. This is an intentional promotion gate, not a test to suppress.
The source-only replacement-resource qualification is detailed in
[Local setup recovery](LOCAL-SETUP-RECOVERY.md).

### Promotion gate (do not merge or release this draft as-is)

The checked-in desktop-host source in this draft is intentionally ahead of
the immutable 0.1.7-dev.20 package. An installed or packaged One application
still consumes the existing reviewed tarball, not these new host source
changes. To qualify a future release, assign a new desktop-host version,
rebuild the immutable tarball, verify its content against the source, and
update its package lock/dependency and distribution version/hash
consistently. Advance One's product version for a new public release; never
overwrite 0.1.17 or publish a different artifact under dev.20. Retain the Core
0.1.1 pin unless a separate reviewed Core upgrade is approved. Run all
installer/signing, actual clean-machine first-setup, uninstall/reinstall
with preserved data, update/rollback and supported-platform gates before
promotion. This draft contains no release or deployment.
