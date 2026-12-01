"use strict";
// Actual app-replacement path, restricted to a fresh synthetic installation.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const { invocation, startCore, runCli } = require("@integral/desktop-host/core-runtime");
const { localSession } = require("@integral/desktop-host/local-session");
const { privateFile, loadState } = require("../desktop/accounts/receipt");
const { verifyLogtoSetup: verifyAccount, ISSUER: issuer } = require("../desktop/accounts/logto-setup");
const { runtimeDiagnostics } = require("./qualify-runtime");
const { backupRuntime } = require("@integral/desktop-host/update-backup");
const { prepareUpdate } = require("../desktop/update-backup");

// Core's `integral up` gives itself 180s. A cold Windows runner can miss that
// window once and succeed on the next start. One retry is the bound; a second
// miss still fails the qualification.
async function startOrRetry(start, stop, options) {
  try {
    return await start(options);
  } catch (error) {
    if (!String(error && error.message).includes("Startup timed out")) throw error;
    console.error(runtimeDiagnostics(options.home));
    console.error("Synthetic runtime startup timed out; stopping and retrying once.");
    try {
      await stop(options.command, ["stop", "--home", options.home, "--json"]);
    } catch {
      /* The timed-out start already asks Core to stop. */
    }
    return await start(options);
  }
}

async function qualify(directory, { requireSettings = false, retainEvidence = false, persistedRuntime = false, resourceDirectory = null } = {}) {
  const baseline = fs.readdirSync(directory).filter(name => /^integral_core-\d+\.\d+\.\d+(?:(?:a|b|rc)\d+)?-py3-none-any\.whl$/.test(name));
  assert.equal(baseline.length, 1, "Require one exact previous Core wheel");
  const resources = resourceDirectory || path.join(__dirname, "../resources");
  const current = invocation({ resources, command: "", prefix: "" });
  const prior = { file: current.file, args: ["tool", "run", "--python", "3.12", "--index-url", "https://pypi.org/simple", "--from", path.resolve(directory, baseline[0]), "integral"] };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "one-upgrade-")), home = path.join(root, "store");
  let cleanupCommand = prior, passed = false;
  const json = file => JSON.parse(fs.readFileSync(file, "utf8"));
  const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
  const privateKeys = () => Object.entries(json(path.join(home, "installation.json")))
    .filter(([key, value]) => /key|token|password|secret/i.test(key) && typeof value === "string")
    .map(([key, value]) => [key, hash(Buffer.from(value))]);
  async function api(runtime, session, route, method = "GET", body) {
    const response = await fetch(new URL(route, runtime.web_url), { method,
      headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}), redirect: "error", signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`Synthetic upgrade API failed: ${method} ${route} (${response.status})`);
    return response.json();
  }
  try {
    const start = options => startOrRetry(startCore, runCli, options);
    let oldRuntime = await start({ home, resources, command: prior });
    if (persistedRuntime) {
      // Exercise the real older Core upgrade command, which persists its own
      // interpreter in installation.json. No production user data is involved.
      const upgraded = await runCli(prior, ["upgrade", "--home", home, "--wheel", path.resolve(directory, baseline[0]), "--json"], {timeout: 30 * 60_000});
      assert.equal(upgraded.version, oldRuntime.version);
      assert.equal(upgraded.installation_id, oldRuntime.installation_id);
      assert.ok(json(path.join(home, "installation.json")).runtime_python);
      oldRuntime = {...upgraded, cli: prior, owned: upgraded.started};
      console.log("Persisted prior Core interpreter created by the supported upgrade command.");
    }
    const oldSession = await localSession(oldRuntime);
    const appResult = await api(oldRuntime, oldSession, "/api/apps", "POST", { name: "Upgrade retention fixture" });
    const app = appResult.app || appResult;
    const trackResult = await api(oldRuntime, oldSession, "/api/tracks", "POST", { title: "Upgrade records", app_id: app.id, visibility: "private" });
    const track = trackResult.track || trackResult;
    const entryResult = await api(oldRuntime, oldSession, "/api/entries", "POST", { track_id: track.id, title: "Retain this exact record", body: "Synthetic upgrade continuity" });
    const entry = entryResult.entry || entryResult;
    assert.ok(app.id && track.id && entry.id, "Synthetic records must have identifiers");
    const state = loadState(home), key = crypto.generateKeyPairSync("ed25519").privateKey;
    const payload = Buffer.from(JSON.stringify({ v: 3, product: "integral-one", installation_id: state.installationId,
      issuer, sub: "upgradefixture", completed_at: new Date().toISOString(), profile: { email: "upgrade@example.invalid", name: "Upgrade fixture" } })).toString("base64url");
    privateFile(path.join(home, "one-account/setup-key.json"), { privateKey: key.export({ format: "pem", type: "pkcs8" }) });
    privateFile(path.join(home, "one-account/activation.json"), { ...state, signedOut: false,
      localSetup: { payload, signature: crypto.sign(null, Buffer.from(payload), key).toString("base64url") } });
    verifyAccount(home, loadState(home));
    const keysBefore = privateKeys(), accountBefore = ["activation.json", "setup-key.json"].map(name => hash(fs.readFileSync(path.join(home, "one-account", name))));
    const backupDirectory = await prepareUpdate({ prepareUpdate: ({ backupDirectory }) => backupRuntime({
      runtime: oldRuntime, directory: backupDirectory, runCli,
      stop: async ({ requireExclusive }) => {
        assert.equal(requireExclusive, true);
        assert.equal(oldRuntime.owned, true);
        const stopped = await runCli(prior, ["stop", "--home", home, "--json", "--if-pid", String(oldRuntime.pid), "--if-created", String(oldRuntime.process_created)]);
        assert.equal(stopped.state, "stopped");
        oldRuntime.owned = false; oldRuntime.stopped = true;
      },
    }) }, root);
    assert.ok(fs.statSync(path.join(backupDirectory, "core.tar.gz")).size > 0, "A cold backup must precede engine replacement");
    assert.deepEqual(["activation.json", "setup-key.json"].map(name => hash(fs.readFileSync(path.join(backupDirectory, "one-account", name)))), accountBefore);
    cleanupCommand = current;
    let expectedKeys = keysBefore;
    const capabilityFile = path.join(resources, "core/storage-upgrade.json");
    if (fs.existsSync(capabilityFile) && json(capabilityFile).managedStorage &&
        !json(path.join(home, "installation.json")).runtime_database_password) {
      // This approval applies only to the fresh synthetic home created above.
      // Exercise the production bridge; never use direct `up` as migration.
      const wheel = current.args[current.args.indexOf("--from") + 1];
      const plan = path.join(root, "reviewed-storage-plan.json");
      const planned = await runCli(current, ["storage-upgrade", "plan", "--home", home,
        "--wheel", wheel, "--plan", plan, "--max-indexes", "2000",
        "--max-index-bytes", "2000000000", "--max-build-bytes", "3000000000"]);
      assert.equal(planned.review_required, true);
      assert.equal(hash(fs.readFileSync(plan)), planned.sha256);
      const userData = path.join(root, "profile");
      const journalFile = path.join(userData, "runtime-updates/installer-storage.json");
      const manager = require("../desktop/runtime-updates/manager").createRuntimeManager({
        app: { isPackaged: true, getVersion: () => require("../package.json").version },
        resources, channel: require("../package.json").integralOneUpdates.channel,
        bundledCore: require("../distribution.json").core, environment: {},
        argv: ["qualification", `--home=${home}`, `--installer-storage-plan=${plan}`,
          `--installer-storage-approved-hash=${planned.sha256}`], getRuntime: () => null,
        cliRunner: async (command, args, options) => {
          try {
            return await runCli(command, args, options);
          } catch (error) {
            if (args[0] === "storage-upgrade") {
              const reason = String(error.message).trim().split(/\r?\n/).at(-1);
              if (/^Offline storage upgrade failed: [A-Za-z0-9_]+\. Retain the reviewed plan and use recovery\.$/.test(reason) ||
                  ["Migration belongs to another home or runtime",
                    "Private database did not become ready",
                    "Maintenance database did not stop; manual recovery required",
                    "Database process or stale readiness requires review",
                    "Linked maintenance paths require recovery review"].includes(reason)) {
                console.error(`Synthetic storage apply reported: ${reason}`);
              }
            }
            throw error;
          }
        },
      });
      try {
        await manager.beforeBoot({ userData });
      } catch (error) {
        if (fs.existsSync(journalFile)) {
          const { phase, failure } = json(journalFile);
          console.error("Synthetic installer migration result:", JSON.stringify({ phase, stage: failure?.stage, category: failure?.category }));
        }
        throw error;
      }
      const journal = json(journalFile);
      assert.equal(journal.phase, "complete");
      assert.equal(journal.approvedHash, planned.sha256);
      // The bridge already verified the exact credential receipt. Pin its
      // resulting identity for all subsequent readback and restart assertions.
      expectedKeys = privateKeys();
      assert.deepEqual(expectedKeys.filter(([key]) => key !== "runtime_database_password"), keysBefore);
      assert.equal(expectedKeys.length, keysBefore.length + 1);
      console.log("Reviewed synthetic legacy-home migration, cold snapshot and owned installer trial: passed.");
    }
    if (persistedRuntime) {
      const manager = require("../desktop/runtime-updates/manager").createRuntimeManager({
        app: {isPackaged: true, getVersion: () => require("../package.json").version},
        resources, channel: require("../package.json").integralOneUpdates.channel,
        bundledCore: require("../distribution.json").core, environment: {},
        argv: ["qualification", "--home=" + home], getRuntime: () => null,
      });
      await manager.beforeBoot({userData: path.join(root, "profile")});
      const adoption = json(path.join(root, "profile/runtime-updates/persisted-runtime.json"));
      assert.equal(adoption.phase, "complete");
      const adoptedPython = json(path.join(home, "installation.json")).runtime_python;
      await manager.beforeBoot({userData: path.join(root, "profile")});
      assert.deepEqual(json(path.join(root, "profile/runtime-updates/persisted-runtime.json")), adoption);
      assert.equal(json(path.join(home, "installation.json")).runtime_python, adoptedPython);
      console.log("Persisted runtime adoption completed and repeated boot did not repeat the upgrade.");
    }
    const next = await start({ home, resources, command: current });
    assert.equal(next.version, require("../distribution.json").core.version, "Replacement must run the new pinned engine");
    assert.equal(next.installation_id, oldRuntime.installation_id);
    assert.deepEqual(privateKeys(), expectedKeys, "Installation keys changed across replacement");
    const session = await localSession(next);
    const retainedResult = await api(next, session, `/api/entries/${entry.id}`);
    const retained = retainedResult.entry || retainedResult;
    assert.equal(retained.id, entry.id); assert.equal(retained.title, "Retain this exact record");
    assert.equal(retained.body, "Synthetic upgrade continuity");
    assert.deepEqual(["activation.json", "setup-key.json"].map(name => hash(fs.readFileSync(path.join(home, "one-account", name)))), accountBefore);
    verifyAccount(home, loadState(home));
    if (requireSettings) {
      await api(next, session, "/api/users/me/timezone", "PATCH", { timezone: "America/Guyana" });
      await api(next, session, "/api/users/me/pinned", "POST", { kind: "app", id: app.id, pinned: true });
      const timezone = await api(next, session, "/api/users/me/timezone");
      const pins = await api(next, session, "/api/users/me/pinned");
      assert.equal(timezone.timezone, "America/Guyana");
      assert.ok(pins.pinned.apps.includes(app.id), "The installed app must retain a pinned App");
      // Invalid credentials must reach normal request validation, not be blocked
      // by the desktop transport. No provider key or online model is required.
      const invalid = await fetch(new URL("/api/users/me/model-credentials", next.web_url), {
        method: "POST", headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
        body: "{}", signal: AbortSignal.timeout(30_000), redirect: "error",
      });
      assert.ok([400, 422].includes(invalid.status), "Desktop model setup is unavailable or accepts invalid credentials");
      assert.equal((await runCli(current, ["stop", "--home", home, "--json"])).state, "stopped");
      const restarted = await start({ home, resources, command: current });
      assert.equal(restarted.installation_id, oldRuntime.installation_id);
      const restartedSession = await localSession(restarted);
      const savedTimezone = await api(restarted, restartedSession, "/api/users/me/timezone");
      const savedPins = await api(restarted, restartedSession, "/api/users/me/pinned");
      assert.equal(savedTimezone.timezone, "America/Guyana");
      assert.ok(savedPins.pinned.apps.includes(app.id), "Pinned App must survive a cold restart");
      const savedEntry = await api(restarted, restartedSession, `/api/entries/${entry.id}`);
      assert.equal((savedEntry.entry || savedEntry).body, "Synthetic upgrade continuity");
      assert.deepEqual(privateKeys(), expectedKeys, "Installation keys changed after restart");
      assert.deepEqual(["activation.json", "setup-key.json"].map(name => hash(fs.readFileSync(path.join(home, "one-account", name)))), accountBefore);
      verifyAccount(home, loadState(home));
      console.log("Release desktop settings: timezone, pinning, model setup transport and cold-restart retention passed.");
    }
    console.log("Previous Core → composed One engine: backup, App/Track/record, installation keys, account binding and local session retained.");
    passed = true;
  } catch (error) {
    console.error(runtimeDiagnostics(home));
    throw error;
  } finally {
    const stopped = await runCli(cleanupCommand, ["stop", "--home", home, "--json"]);
    assert.equal(stopped.state, "stopped", "Retain synthetic home if shutdown cannot be confirmed");
    if (passed && !retainEvidence) fs.rmSync(root, { recursive: true, force: true });
    else console.log(`Synthetic upgrade evidence retained: ${root}`);
  }
}
module.exports = { qualify, startOrRetry };
if (require.main === module) {
  const flags = process.argv.slice(3);
  if (process.argv.length < 3 || flags.some(flag => !["--require-settings", "--retain-evidence", "--persisted-runtime"].includes(flag)) || new Set(flags).size !== flags.length)
    throw new Error("Usage: node scripts/qualify-upgrade.js <previous-Core-wheel-directory> [--require-settings] [--retain-evidence] [--persisted-runtime]");
  qualify(path.resolve(process.argv[2]), { requireSettings: flags.includes("--require-settings"), retainEvidence: flags.includes("--retain-evidence"), persistedRuntime: flags.includes("--persisted-runtime") }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
