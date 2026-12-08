# Reinstall and local setup recovery

A normal application replacement leaves the persistent local workspace and its
verified activation record intact. A fresh version-3 record can be opened
offline after replacing the application bundle; reinstalling is not a reset.
The regression fixture separates a disposable application bundle marker from
the persistent workspace and verifies the record is unchanged, then drives the
normal account controller with the existing valid setup fixture. It is not a
signed installer or production identity-provider test.

If the existing record cannot be verified, successful online sign-in does not
establish ownership of the old local record. Incompatible legacy records,
unreadable/invalid records and unavailable signing material require reviewed
recovery. The screenshot alone cannot distinguish those causes. The account
page now explains this before asking the user to repeat sign-in, advises
preserving files, and shows the already-supported local workspace recovery
option where present. The latter does not repair an online account binding.
Workspace startup and storage checks are unchanged.

Do not delete activation files, private signing material, or the workspace as
part of reinstall troubleshooting. No account secrets or setup files should be
sent to support. For a reviewed recovery, support should establish the previous
valid installation identity and match the verified account through the
supported account process. If these cannot be established, preserve existing
data and arrange a reviewed migration rather than silently replacing the
binding. No automatic repair or conversion is provided by this change.

## Reconciled source verification

The optional source-only qualification script, `scripts/qualify-source-runtime.js`,
accepts two distinct disposable copies of the same reviewed bundle resources,
validates their manifests and pinned runtime, runs help-only preparation, then
exercises the complete Core owner-profile API lifecycle in an isolated temporary
workspace. It does not package or replace an actual installation. Use isolated
uv, Python and temporary directories; pass a copy of the Resources directory
as each positional argument, not the production application path.

On Dec 8 the actual reconciled host source started a new Core 0.1.1 runtime
with verified progression 0,1,2,3,4. It initialized a synthetic owner profile,
persisted a local name edit through the real Core API, stopped the owned
runtime, then restarted the same workspace with the second verified bundle
resource copy (stages 0,0,1,2,3,4). The original installation and owner identity,
local name edit, and controller session remained valid. Final shutdown succeeded.
This confirms persistent workspace continuity across a resource replacement
and cold restart, alongside the separate account-controller fixture that checks
offline activation-record continuity. It does not establish signed installer
replacement, real provider sign-in or legacy binding recovery.

Release gate: test an actual signed installer replacement on a clean disposable
Mac profile, first with a valid current-version record, then with an existing
legacy installation under an agreed migration protocol. Record only
non-sensitive results. Do not use real customer records for qualification.
