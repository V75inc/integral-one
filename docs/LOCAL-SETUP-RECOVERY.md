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

Release gate: test an actual signed installer replacement on a clean disposal
Mac profile, first with a valid current-version record, then with an existing
legacy installation under an agreed migration protocol. Record only
non-sensitive results. Do not use real customer records for qualification.
