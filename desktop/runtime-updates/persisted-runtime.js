"use strict";
// A previous `integral upgrade` pins an installation-local interpreter. A
// reviewed One wheel cannot replace that pin simply by launching `integral up`.
// Use Core's existing backed-up upgrade operation, under One's product lock,
// and retain a cold snapshot before adopting the newly selected exact wheel.
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const { compareCore } = require("../release-contract");
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
function read(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 65536) throw new Error("Runtime selection requires a regular private record.");
  return JSON.parse(fs.readFileSync(file, "utf8"));
}
function write(file, value) {
  if (fs.existsSync(file)) read(file);
  const temporary = file + "." + crypto.randomUUID();
  try { fs.writeFileSync(temporary, JSON.stringify(value), {flag: "wx", mode: 0o600}); fs.renameSync(temporary, file); }
  finally { fs.rmSync(temporary, {force: true}); }
}
function baseVersion(value) {
  // PEP 440 local build identifiers occur in previously deployed development
  // environments. They are not eligible release versions; compare the base
  // version solely to prevent an unintended downgrade of an existing home.
  if (typeof value !== "string" || !/^\d+\.\d+\.\d+(?:(?:a|b|rc)\d+)?(?:\+[A-Za-z0-9]+(?:[.\-_][A-Za-z0-9]+)*)?$/.test(value))
    throw new Error("The installed Core version is unknown. Review the workspace before replacing it.");
  return value.split("+")[0];
}
async function adoptPersistedRuntime({root, home, cli, version, cliRunner, copyHome, identity}) {
  const installationFile = path.join(home, "installation.json"), file = path.join(root, "persisted-runtime.json");
  let previous = fs.existsSync(file) ? read(file) : null;
  const status = () => cliRunner(cli, ["status", "--home", home, "--json"]);
  async function stopped() {
    const current = await status();
    if (current.state !== "stopped" || fs.existsSync(path.join(home, "postgres/postmaster.pid")) || fs.existsSync(path.join(home, "database.json")))
      throw new Error("Close the existing workspace and its database before adopting the new Integral runtime.");
    return current;
  }
  async function recover(pending) {
    const parent = path.dirname(home), validPath = (value, prefix) => typeof value === "string" && path.dirname(value) === parent && new RegExp(`^${prefix}[a-f0-9-]{36}$`).test(path.basename(value));
    if (pending.home !== home || !validPath(pending.snapshot, "\\.one-selection-snapshot-")) throw new Error("The runtime recovery snapshot does not match this workspace.");
    if (pending.phase === "trial") {
      await stopped();
      pending.retained = path.join(parent, ".one-selection-recovery-" + crypto.randomUUID());
      pending.phase = "restoring"; write(file, pending);
    }
    if (!validPath(pending.retained, "\\.one-selection-recovery-")) throw new Error("Invalid runtime recovery location.");
    if (fs.existsSync(pending.snapshot)) {
      if (fs.lstatSync(pending.snapshot).isSymbolicLink() || read(path.join(pending.snapshot, "installation.json")).installation_id !== pending.installationId || !isDeepStrictEqual(identity(pending.snapshot), pending.identity)) throw new Error("The pre-upgrade snapshot identity changed.");
      if (fs.existsSync(home)) {
        await stopped();
        if (fs.lstatSync(home).isSymbolicLink() || fs.existsSync(pending.retained)) throw new Error("Runtime recovery requires an exclusive workspace directory.");
        fs.renameSync(home, pending.retained);
      }
      if (!fs.existsSync(pending.retained) || fs.lstatSync(pending.retained).isSymbolicLink()) throw new Error("The failed workspace was not retained.");
      fs.renameSync(pending.snapshot, home);
    }
    if (!fs.existsSync(home) || !fs.existsSync(pending.retained) || read(installationFile).installation_id !== pending.installationId || !isDeepStrictEqual(identity(home), pending.identity)) throw new Error("The previous workspace could not be verified after recovery.");
    write(file, {schemaVersion: 1, phase: "restored", home, retained: pending.retained, version: pending.version});
    throw new Error("The selected runtime could not be adopted. The previous workspace was restored and the failed copy retained. Reopen Integral after reviewing the upgrade.");
  }
  if (previous && (previous.schemaVersion !== 1 || previous.home !== home || !["trial", "restoring", "complete", "restored"].includes(previous.phase))) throw new Error("Runtime selection belongs to a different workspace.");
  if (["trial", "restoring"].includes(previous?.phase)) await recover(previous);
  if (!fs.existsSync(installationFile)) return;
  const config = read(installationFile);
  if (!config.runtime_python) return;
  if (config.deployment_profile !== "desktop_single_user" || typeof config.runtime_python !== "string" || !path.isAbsolute(config.runtime_python)) throw new Error("Review the installation's persisted Core runtime before starting Integral.");
  const index = cli.args.indexOf("--from"), wheel = index >= 0 && cli.args[index+1];
  if (!wheel || !path.isAbsolute(wheel) || cli.args.at(-1) !== "integral" || !fs.lstatSync(wheel).isFile() || fs.lstatSync(wheel).isSymbolicLink()) throw new Error("A reviewed runtime wheel is required for desktop adoption.");
  const wheelHash = digest(fs.readFileSync(wheel)), selectedPath = digest(config.runtime_python);
  const current = await status();
  if (current.installation_id !== config.installation_id) throw new Error("Runtime status does not match this installation.");
  if (previous?.phase === "complete" && previous.installationId === config.installation_id && previous.version === version && previous.wheelHash === wheelHash && previous.selectedPath === selectedPath && current.version === version) return;
  if (compareCore(baseVersion(current.version), version) > 0) throw new Error("An independently installed newer Core is selected. Review it before launching an older Integral installer.");
  const cold = await stopped();
  if (cold.installation_id !== config.installation_id || cold.version !== current.version || !isDeepStrictEqual(read(installationFile), config)) throw new Error("Workspace changed while preparing runtime adoption.");
  const before = identity(home), snapshot = path.join(path.dirname(home), ".one-selection-snapshot-" + crypto.randomUUID());
  copyHome(home, snapshot);
  if (!isDeepStrictEqual(identity(snapshot), before)) throw new Error("The pre-upgrade snapshot did not preserve installation identity.");
  const pending = {schemaVersion: 1, phase: "trial", home, snapshot, identity: before, version, wheelHash, installationId: config.installation_id};
  write(file, pending);
  let result;
  try {
    result = await cliRunner(cli, ["upgrade", "--home", home, "--wheel", wheel, "--json"], {timeout: 30 * 60_000});
    const next = read(installationFile);
    if (result.state !== "ready" || result.started !== true || result.version !== version || result.installation_id !== config.installation_id || next.installation_id !== config.installation_id || typeof next.runtime_python !== "string" || next.runtime_python === config.runtime_python || !isDeepStrictEqual(identity(home), before)) throw new Error("The upgraded Core did not preserve the selected version and installation identity.");
    if (!Number.isSafeInteger(result.pid) || typeof result.process_created !== "number") throw new Error("Upgrade returned no owned runtime receipt.");
    const closed = await cliRunner(cli, ["stop", "--home", home, "--json", "--if-pid", String(result.pid), "--if-created", String(result.process_created)]);
    if (closed.state !== "stopped") throw new Error("The verified upgrade trial did not stop.");
    await stopped();
    write(file, {...pending, phase: "complete", selectedPath: digest(next.runtime_python)});
  } catch (error) {
    // A failed command may leave a process alive. Only stop the exact owned
    // trial receipt; never stop an unrelated or unverified process to recover.
    if (result?.started === true && result.installation_id === config.installation_id && Number.isSafeInteger(result.pid) && typeof result.process_created === "number") {
      const active = await status();
      if (active.pid === result.pid && active.process_created === result.process_created && active.installation_id === config.installation_id) {
        await cliRunner(cli, ["stop", "--home", home, "--json", "--if-pid", String(result.pid), "--if-created", String(result.process_created)]);
      }
    }
    await recover(pending);
  }
}
module.exports = { adoptPersistedRuntime };
