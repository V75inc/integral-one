'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const { validateWorkspace } = require('./origins');

function invocation({ resources, command = process.env.INTEGRAL_CORE_COMMAND,
                      prefix = process.env.INTEGRAL_CORE_ARGS }) {
  if (command) {
    const args = prefix ? JSON.parse(prefix) : [];
    if (!Array.isArray(args) || args.some(value => typeof value !== 'string')) {
      throw new Error('INTEGRAL_CORE_ARGS must be a JSON array of arguments.');
    }
    return { file: command, args };
  }
  const manifestPath = path.join(resources, 'core', 'runtime.json');
  if (fs.existsSync(manifestPath)) {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const allowed = ['contract_version', 'coreWheel', 'platform', 'arch', 'sha256', 'harness_provider_id', 'deployment_profile', 'runtime_contract_version', 'runtime_preset'];
    if (!manifest || manifest.runtime_contract_version !== 1 || manifest.runtime_preset !== 'local' || manifest.contract_version !== 1 || manifest.deployment_profile !== 'desktop_single_user' || Object.keys(manifest).some(key => !allowed.includes(key))) {
      throw new Error('Invalid bundled runtime manifest.');
    }
    if (manifest.platform !== process.platform || manifest.arch !== process.arch) {
      throw new Error('The bundled Core runtime targets a different platform.');
    }
    for (const name of [manifest.coreWheel]) {
      if (typeof name !== 'string' || path.basename(name) !== name || !name.endsWith('.whl')) {
        throw new Error('Invalid bundled runtime manifest.');
      }
    }
    const base = path.dirname(manifestPath);
    const uvName = process.platform === 'win32' ? 'uv.exe' : 'uv';
    for (const [name, hashKey] of [[manifest.coreWheel, manifest.coreWheel], [uvName, 'uv']]) {
      const expected = manifest.sha256?.[hashKey];
      if (typeof expected !== 'string' || !/^[a-f0-9]{64}$/.test(expected) ||
          crypto.createHash('sha256').update(fs.readFileSync(path.join(base, name))).digest('hex') !== expected) {
        throw new Error('The bundled runtime failed its integrity check. Reinstall Integral.');
      }
    }
    return {
      file: path.join(base, process.platform === 'win32' ? 'uv.exe' : 'uv'),
      args: ['tool', 'run', '--managed-python', '--python', '3.12', '--index-url', 'https://pypi.org/simple',
        '--from', path.join(base, manifest.coreWheel), 'integral'],
    };
  }
  return { file: 'integral', args: [] };
}

const setupProgress = completed => ({ completed, total: 4 });

function runCli(command, args, { timeout = 300_000, spawnProcess = spawn, onProgress, expectJson = true, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Workspace preparation cancelled.'));
    const env = { ...process.env };
    delete env.PYTHONPATH;
    // Core reads UTF-8 source and writes JSON on every supported host.
    env.PYTHONUTF8 = '1';
    if (args[0] === 'up' && onProgress) env.INTEGRAL_SETUP_PROGRESS = '1';
    const child = spawnProcess(command.file, [...command.args, ...args], {
      env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let progressLine = '';
    let lastProgress = '';
    let corePhase = '';
    let timedOut = false;
    const cancel = () => child.kill();
    signal?.addEventListener('abort', cancel, { once: true });
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeout);
    child.stdout.on('data', chunk => { if (expectJson) stdout += chunk; });
    child.stderr.on('data', chunk => {
      stderr = (stderr + chunk).slice(-8000);
      // Only fixed status messages reach the splash. Never forward logs, paths,
      // dependency names or arbitrary subprocess output into its renderer.
      if (!onProgress) return;
      progressLine += chunk;
      const lines = progressLine.split(/[\r\n]/);
      progressLine = lines.pop().slice(-1024);
      for (const line of lines) {
        let status;
        if (line === 'integral-setup: database' || (!corePhase && /^Creating virtual environment at: .*database-runtime$/.test(line))) {
          if (corePhase !== 'workspace') corePhase = 'database';
        } else if (line === 'integral-setup: workspace') {
          corePhase = 'workspace';
        }
        if (corePhase === 'database') status = 'Preparing your local database…';
        else if (corePhase === 'workspace') status = 'Starting your workspace…';
        else if (/^Downloading cpython-/.test(line)) status = 'Downloading Python for your workspace...';
        else if (/^Downloading /.test(line)) status = 'Downloading workspace components...';
        else if (/^(Prepared |Installed | Downloaded |Downloaded )/.test(line)) status = 'Preparing your workspace...';
        if (status && status !== lastProgress) {
          lastProgress = status;
          onProgress(status, setupProgress(corePhase === 'workspace' ? 2 : corePhase === 'database' ? 1 : 0));
        }
      }
    });
    child.on('error', error => { cleanup(); reject(error); });
    child.on('close', code => {
      cleanup();
      if (signal?.aborted) return reject(new Error('Workspace preparation cancelled.'));
      if (timedOut) return reject(new Error(args[0] === 'up'
        ? 'Preparing your workspace took too long. Check your internet connection and try again.'
        : 'The workspace operation timed out. Retry the operation.'));
      if (code !== 0) {
        const details = stderr.trim();
        // Native error boxes can clip long messages. Keep the end of startup
        // stderr, where the failing command reports its error after provisioning.
        const visible = args[0] === 'up'
          ? details.split(/[\r\n]+/).slice(-8).join('\n').slice(-1200)
          : details;
        const error = new Error(visible || `Core exited with code ${code}.`);
        error.exitCode = code;
        return reject(error);
      }
      if (!expectJson) return resolve(true);
      try { resolve(JSON.parse(stdout)); } catch { reject(new Error('Core returned an invalid runtime descriptor.')); }
    });
  });
}

// A verified bundled tool can be prepared while the user signs in. This
// command only resolves/downloads the runtime and reads the CLI's help.
// It has no home argument and does not initialize or start a workspace.
function prepareBundledCore({ resources, runner = runCli } = {}) {
  const controller = new AbortController();
  let listener = null;
  let lastStatus = 'Preparing workspace components…';
  function onProgress(status) {
    // runCli only emits its fixed, safe setup labels, not process output.
    lastStatus = status;
    listener?.(lastStatus, setupProgress(0));
  }
  const result = Promise.resolve().then(async () => {
    const manifest = path.join(resources, 'core', 'runtime.json');
    if (!fs.existsSync(manifest)) return false;
    const cli = invocation({ resources, command: '', prefix: '' });
    await runner(cli, ['--help'], {
      timeout: 30 * 60_000, expectJson: false, signal: controller.signal, onProgress,
    });
    return true;
  }).catch(() => false);
  return {
    result, cancel: () => controller.abort(),
    subscribe(report) {
      listener = report;
      listener(lastStatus, setupProgress(0));
      return () => { if (listener === report) listener = null; };
    },
  };
}

async function startCore({ home, resources, command, runner = runCli, request = fetch, onProgress, expectedVersion }) {
  const cli = command || invocation({ resources });
  const args = ['up', '--home', home, '--no-open', '--json', '--profile', 'desktop_single_user'];
  // A first run downloads Python and the wheel's dependencies. Slow connections
  // need a larger provisioning bound; stop/session/backup keep the default bound.
  onProgress?.('Preparing your private workspace. First-time setup may take several minutes...', setupProgress(0));
  const runtime = await runner(cli, args, { timeout: 30 * 60_000, onProgress });
  if (runtime.contract_version !== 1 || runtime.state !== 'ready' || !runtime.installation_id || typeof runtime.started !== 'boolean') {
    throw new Error('This Core release does not support the desktop runtime contract.');
  }
  if (expectedVersion && runtime.version !== expectedVersion) {
    throw new Error('The running Core does not match the selected Integral version. Close the workspace and retry the reviewed runtime upgrade.');
  }
  if (runtime.deployment_profile !== 'desktop_single_user' || runtime.desktop_contract_version !== 1) {
    throw new Error('Core did not start with the desktop single-owner profile. Upgrade Core and restart the installation.');
  }
  if (runtime.harness_provider_id !== 'integral_native') {
    throw new Error('This Core runtime predates the native-only harness. Upgrade Core and restart the installation.');
  }
  if (runtime.runtime_contract_version !== 1 || !runtime.supported_runtime_presets?.includes('local')) {
    throw new Error('This Integral installation needs an updated runtime. Install the latest Integral version and reopen your workspace.');
  }
  const workspace = validateWorkspace(runtime.web_url);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(workspace).hostname)) {
    throw new Error('The local runtime returned a nonlocal workspace.');
  }
  // Verify the running API as well as the installed CLI: an older process may
  // already own this installation and advertise the legacy profile name.
  onProgress?.('Checking workspace readiness…', setupProgress(3));
  const response = await request(new URL('/api/meta/deployment', workspace), {
    redirect: 'error', signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error('Your workspace did not finish starting. Restart Integral and try again.');
  const capabilities = await response.json();
  if (capabilities.runtime?.contract_version !== 1 || capabilities.runtime?.preset !== 'local' || capabilities.runtime?.identity !== 'installation_owner') {
    throw new Error('An older or incompatible Integral session is running. Quit Integral and reopen it to finish updating.');
  }
  onProgress?.('Workspace ready.', setupProgress(4));
  return { ...runtime, web_url: workspace, cli, owned: runtime.started };
}

module.exports = { validateWorkspace, invocation, runCli, startCore, prepareBundledCore };
