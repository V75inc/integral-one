import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

function ConfiguredSignIn({ linkedAccount }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(null);
  const [accountChoiceRequired, setAccountChoiceRequired] = useState(false);
  useEffect(() => {
    return window.integralActivation.onStatus((status) => {
      if (typeof status?.message === "string" && status.message) {
        setNotice({ message: status.message, kind: status.kind });
        if (status.kind === "linked-account") setAccountChoiceRequired(true);
      }
    });
  }, []);
  function clearStatus() {
    setError("");
    setNotice(null);
  }
  async function openBrowser(restart = false) {
    clearStatus();
    setBusy(true);
    try {
      if (restart) await window.integralActivation.restartSignin();
      else await window.integralActivation.start();
    } catch {
      setError("The browser could not be opened. Try again.");
    } finally {
      setBusy(false);
    }
  }
  const status = notice?.message || error;
  const differentAccount = accountChoiceRequired;
  return (
    <>
      <div className="browser-handoff" role="status">
        {linkedAccount && (
          <p className="linked-account">
            This workspace uses <strong>{linkedAccount}</strong>.
          </p>
        )}
        {!status && (
          <>
            <p>Finish signing in in your browser, then return here.</p>
            <p className="handoff-hint">
              Once Integral One opens, you can close the browser tab.
            </p>
          </>
        )}
        {status ? (
          <p className="error" role="alert">
            {status}
          </p>
        ) : null}
        {differentAccount && (
          <p className="handoff-hint">
            Choose the account used to set up this workspace, or continue offline.
          </p>
        )}
      </div>
      <button
        type="button"
        className="action primary"
        disabled={busy}
        onClick={() => openBrowser(differentAccount)}
      >
        {busy ? "Opening your browser…" : differentAccount ? "Choose your workspace account" : "Continue in your browser"}
      </button>
      {!differentAccount && (
        <button
          type="button"
          className="text-action"
          disabled={busy}
          onClick={() => openBrowser(true)}
        >
          Restart sign-in
        </button>
      )}
    </>
  );
}

function UnconfiguredPreview() {
  return (
    <p className="status-area">
      Account signup is unavailable in this preview. Existing local data is preserved.
    </p>
  );
}

function App() {
  const [context, setContext] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    window.integralActivation
      .context()
      .then((value) => setContext(value))
      .catch(() =>
        setError("Signup is unavailable. Close this window and try again."),
      );
  }, []);
  const returning = Boolean(context?.returning);
  const recoveryNeeded = Boolean(context?.recoveryNeeded);
  return (
    <main className="account-page">
      <div className="account-titlebar" aria-hidden="true" />
      <header className="account-header">
        <div className="wordmark">
          <img src="/integral-logo.svg" alt="" aria-hidden="true" />
          <span aria-label="Integral One">
            Integral <span className="edition">| one</span>
          </span>
        </div>
        <h1>{recoveryNeeded ? "Recover local setup" : returning ? "Welcome back" : "Create your account"}</h1>
        <p className="subtitle">
          {recoveryNeeded
            ? "Your existing files are preserved."
            : returning
            ? "Sign in to Integral One."
            : "Get started with Integral One."}
        </p>
      </header>
      <section
        className="account-body"
        aria-label={returning ? "Sign in" : "Sign up"}
      >
        {!context ? (
          <p className="status-area" role="status">
            Loading your account options…
          </p>
        ) : (
          <>
            {recoveryNeeded && (
              <div className="browser-handoff" role="status">
                <p className="error" role="alert">
                  Your local account setup record could not be verified. It has been preserved.
                </p>
                <p>Reinstalling the application or signing in again does not repair an unverified local record.</p>
                <p>Do not delete your workspace or setup files. Contact support@v75inc.com for a reviewed recovery. Do not send account secrets or setup files.</p>
              </div>
            )}
            {!recoveryNeeded && (
              context.configured ? (
                <ConfiguredSignIn linkedAccount={context.linkedAccount} />
              ) : (
                <UnconfiguredPreview />
              )
            )}
            {context.canContinueOffline && (
              <button
                type="button"
                className="action secondary offline-action"
                onClick={() => window.integralActivation.offline()}
              >
                Continue offline
              </button>
            )}
          </>
        )}
      </section>
      <p className="privacy">
        Your files and records stay on this computer.
        <br />
        After signup, Integral One works offline.
      </p>
      <details className="privacy-details">
        <summary>Privacy and your account</summary>
        <div className="help-content">
          <p>
            V75 Inc. maintains Integral One. Signup uses Logto at
            https://auth.saas.apps.trueselph.com/oidc, and this tenant’s user list includes dev signups.
            Registered-account counts do not measure ongoing activity or completed installations.
          </p>
          <p>
            Your local files stay on this computer. The setup record stays here
            so you can keep working offline. Signing out or deleting the online
            account does not erase your local workspace; sign-out is not a
            filesystem lock.
          </p>
          <p>
            If you choose hosted AI or another network service, the information
            needed for that request goes to that service. Signing in never
            uploads your workspace to Business.
          </p>
          <p>
            Privacy or account requests: support@v75inc.com. The full
            development-preview notice is included as PRIVACY.md with the
            application and in the repository. Production retention and deletion
            arrangements must be finalized before launch.
          </p>
        </div>
      </details>
      {error && !context && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {context &&
        context.existingData &&
        (!context.returning || context.recoveryNeeded) && (
          <div className="account-help">
            <details open={recoveryNeeded || undefined}>
              <summary>Open an existing workspace</summary>
              <div className="help-content">
                <p>
                  This existing local recovery option does not repair or change
                  your online account link. Workspace storage checks still apply.
                </p>
                <button
                  type="button"
                  className="action secondary"
                  onClick={() => window.integralActivation.recover()}
                >
                  Open local workspace
                </button>
              </div>
            </details>
          </div>
        )}
      {context?.environment !== "production" &&
        !context?.configured &&
        context && <p className="environment">Development preview</p>}
    </main>
  );
}

createRoot(document.getElementById("root")).render(<App />);
