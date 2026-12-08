'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateWorkspace, invocation, startCore, runCli, prepareBundledCore } = require('../lib/core-runtime');

test('workspace URL restricts insecure origins and embedded credentials', () => {
  assert.equal(validateWorkspace('http://127.0.0.1:9006/'), 'http://127.0.0.1:9006');
  assert.equal(validateWorkspace('https://integral.example/workspace'), 'https://integral.example/workspace');
  for (const url of ['http://remote.example', 'file:///tmp/app', 'javascript:alert(1)', 'https://user:secret@example.com']) {
    assert.throws(() => validateWorkspace(url));
  }
});
test('configured executable and arguments stay separate from a shell', () => {
  assert.deepEqual(invocation({ resources: '/missing', command: '/a b/python', prefix: '["-m","app.cli"]' }),
    { file: '/a b/python', args: ['-m', 'app.cli'] });
  assert.throws(() => invocation({ resources: '/missing', command: 'integral', prefix: '"up"' }));
});
test('desktop starts a blank Core installation and attaches without claiming an existing runtime', async () => {
  const calls = [];
  const runtime = await startCore({ home: '/private/home', resources: '/missing',
    command: { file: 'integral', args: [] }, request: async (url, options) => {
      assert.equal(url.href, 'http://127.0.0.1:9006/api/meta/deployment');
      assert.equal(options.redirect, 'error');
      return {ok: true, json: async () => ({runtime: {contract_version: 1, preset: 'local', identity: 'installation_owner'}})};
    }, runner: async (_cli, args, options) => {
      assert.equal(options.timeout, 30 * 60_000);
      calls.push(args);
      return args[0] === 'status' ? { state: 'ready' } : {
        state: 'ready', contract_version: 1, deployment_profile: 'desktop_single_user', runtime_contract_version: 1, supported_runtime_presets: ['hosted', 'local'], desktop_contract_version: 1, harness_provider_id: 'integral_native', started: false, installation_id: 'abc', web_url: 'http://127.0.0.1:9006', home: '/private/home',
      };
    } });
  assert.equal(runtime.owned, false);
  assert.deepEqual(calls[0], ['up', '--home', '/private/home', '--no-open', '--json', '--profile', 'desktop_single_user']);
});

function fakeProcess() {
  const { EventEmitter } = require('node:events');
  const child = new EventEmitter();
  child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
  child.kills = 0; child.kill = () => { child.kills++; };
  return child;
}

test('cold provisioning survives five minutes and reports only fixed progress messages', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const child = fakeProcess(), progress = [], milestones = [];
  const result = runCli({file: 'uv', args: ['tool', 'run']}, ['up'], {
    timeout: 30 * 60_000,
    spawnProcess: (_file, _args, { env }) => {
      assert.equal(env.PYTHONUTF8, '1');
      return child;
    },
    onProgress: (message, phase) => { progress.push(message); milestones.push(phase.completed); assert.equal(phase.total, 4); },
  });
  child.stderr.emit('data', 'Downloading cpy');
  child.stderr.emit('data', 'thon-3.12 (20MiB)\nDownloading private-package (1MiB)\n');
  child.stderr.emit('data', 'Downloading another-package\nsecret /Users/private/token=abc\nInstalled 150 packages\n');
  child.stderr.emit('data', 'integral-setup: database\nDownloading pgserver\nintegral-setup: workspace\n');
  t.mock.timers.tick(6 * 60_000);
  assert.equal(child.kills, 0);
  child.stdout.emit('data', '{"state":"ready"}'); child.emit('close', 0);
  assert.deepEqual(await result, {state: 'ready'});
  assert.deepEqual(progress, ['Downloading Python for your workspace...', 'Downloading workspace components...', 'Preparing your workspace...', 'Preparing your local database…', 'Starting your workspace…']);
  assert.deepEqual(milestones, [0, 0, 0, 1, 2]);
});

test('cold provisioning has a bounded retry message and ordinary operations keep five minutes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const setup = fakeProcess();
  const setupResult = assert.rejects(runCli({file: 'uv', args: []}, ['up'], {
    timeout: 30 * 60_000, spawnProcess: () => setup,
  }), /Check your internet connection and try again/);
  t.mock.timers.tick(30 * 60_000); assert.equal(setup.kills, 1); setup.emit('close', null); await setupResult;
  const stop = fakeProcess();
  const stopResult = assert.rejects(runCli({file: 'uv', args: []}, ['stop'], {
    spawnProcess: () => stop,
  }), /workspace operation timed out/);
  t.mock.timers.tick(300_000); assert.equal(stop.kills, 1); stop.emit('close', null); await stopResult;
});
test('startup failure keeps the error visible after lengthy provisioning output', async () => {
  const child = fakeProcess();
  const failure = assert.rejects(runCli({file: 'uv', args: []}, ['up'], {
    spawnProcess: () => child,
  }), error => {
    assert.match(error.message, /Database setup failed: test error$/);
    assert.doesNotMatch(error.message, /Downloading cpython/);
    assert.ok(error.message.length <= 1200);
    return true;
  });
  child.stderr.emit('data', 'Downloading cpython\n' + 'Downloading package\n'.repeat(40));
  child.stderr.emit('data', 'Database setup failed: test error\n');
  child.emit('close', 1);
  await failure;
});
test('rejects incompatible descriptors and a remote local-runtime endpoint', async () => {
  for (const descriptor of [{ contract_version: 2 }, { contract_version: 1, web_url: 'https://remote.example' }]) {
    await assert.rejects(startCore({ home: '/home', resources: '/missing', command: { file: 'integral', args: [] },
      runner: async (_cli, args) => args[0] === 'status' ? { state: 'stopped' } : {
        state: 'ready', started: true, installation_id: 'abc', ...descriptor,
      } }));
  }
});

for (const harness of [undefined, 'jvagent']) {
  test(`rejects a Core runtime with legacy or missing harness identity: ${harness}`, async () => {
    await assert.rejects(startCore({home: '/home', resources: '/missing', command: {file: 'integral', args: []}, runner: async () => ({contract_version: 1, state: 'ready', deployment_profile: 'desktop_single_user', runtime_contract_version: 1, supported_runtime_presets: ['hosted', 'local'], desktop_contract_version: 1, started: true, installation_id: 'abc', web_url: 'http://127.0.0.1:9006', harness_provider_id: harness})}), /native-only harness/);
  });
}

test('Core-only bundled manifests launch without a legacy harness dependency', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const resources = fs.mkdtempSync(path.join(os.tmpdir(), 'integral-runtime-'));
  const base = path.join(resources, 'core');
  fs.mkdirSync(base);
  try {
    const crypto = require('node:crypto');
    const wheel = 'integral_core-test.whl';
    const uvName = process.platform === 'win32' ? 'uv.exe' : 'uv';
    fs.writeFileSync(path.join(base, wheel), 'wheel');
    fs.writeFileSync(path.join(base, uvName), 'launcher');
    const hash = value => crypto.createHash('sha256').update(value).digest('hex');
    const manifest = { contract_version: 1, runtime_contract_version: 1, runtime_preset: 'local', coreWheel: wheel, deployment_profile: 'desktop_single_user', platform: process.platform, arch: process.arch,
      harness_provider_id: 'integral_native', sha256: { [wheel]: hash('wheel'), uv: hash('launcher') } };
    fs.writeFileSync(path.join(base, 'runtime.json'), JSON.stringify(manifest));
    const cli = invocation({ resources, command: '', prefix: '' });
    const labels = [];
    const prewarm = prepareBundledCore({ resources, runner: async (verified, args, options) => {
      assert.deepEqual(verified, cli);
      assert.deepEqual(args, ['--help']);
      assert.equal(options.expectJson, false);
      assert.equal(options.signal.aborted, false);
      options.onProgress('Downloading workspace components...');
    }});
    const unsubscribe = prewarm.subscribe((label, phase) => { labels.push(label); assert.equal(phase.completed, 0); });
    assert.equal(await prewarm.result, true);
    unsubscribe();
    assert.deepEqual(labels, ['Preparing workspace components…', 'Downloading workspace components...']);

    assert.deepEqual(cli.args, ['tool', 'run', '--managed-python', '--python', '3.12', '--index-url', 'https://pypi.org/simple',
      '--from', path.join(base, manifest.coreWheel), 'integral']);
    fs.writeFileSync(path.join(base, 'runtime.json'), JSON.stringify({ ...manifest, agentWheel: 'retired-jvagent.whl' }));
    assert.throws(() => invocation({ resources, command: '', prefix: '' }), /Invalid bundled runtime/);
    assert.equal(await prepareBundledCore({ resources, runner: () => assert.fail('Invalid manifest may not run') }).result, false);
    fs.writeFileSync(path.join(base, 'runtime.json'), JSON.stringify({ ...manifest, contract_version: 2 }));
    assert.throws(() => invocation({ resources, command: '', prefix: '' }), /Invalid bundled runtime/);
    fs.writeFileSync(path.join(base, 'runtime.json'), JSON.stringify({ ...manifest, coreWheel: '../escape.whl' }));
    assert.throws(() => invocation({ resources, command: '', prefix: '' }), /Invalid bundled runtime/);
  } finally {
    fs.rmSync(resources, { recursive: true, force: true });
  }
});

test('rejects a profile label without the enforced desktop contract', async () => {
  await assert.rejects(startCore({ home: '/private/home', resources: '/missing', command: { file: 'integral', args: [] }, runner: async () => ({
    state: 'ready', contract_version: 1, deployment_profile: 'desktop_single_user', harness_provider_id: 'integral_native', started: true, installation_id: 'synthetic', web_url: 'http://127.0.0.1:19006',
  }) }), /single-owner profile/);
});


test('rejects a profile-only Core without the neutral runtime contract', async () => {
  await assert.rejects(startCore({ home: '/private/home', resources: '/missing',
    command: {file: 'integral', args: []}, runner: async () => ({
      contract_version: 1, state: 'ready', started: false, installation_id: 'abc',
      deployment_profile: 'desktop_single_user', desktop_contract_version: 1,
      harness_provider_id: 'integral_native', web_url: 'http://127.0.0.1:9006'
    }) }), /updated runtime/);
});


for (const capabilities of [{}, {runtime: {contract_version: 1, preset: 'hosted', identity: 'accounts'}}]) {
  test('a new CLI cannot disguise a legacy or hosted running API', async () => {
    await assert.rejects(startCore({home: '/home', resources: '/missing',
      command: {file: 'integral', args: []},
      runner: async () => ({contract_version: 1, state: 'ready', started: false,
        installation_id: 'abc', deployment_profile: 'desktop_single_user',
        desktop_contract_version: 1, runtime_contract_version: 1,
        supported_runtime_presets: ['local', 'hosted'], harness_provider_id: 'integral_native',
        web_url: 'http://127.0.0.1:9006'}),
      request: async () => ({ok: true, json: async () => capabilities})
    }), /older or incompatible/);
  });
}

test('a packaged host refuses a mismatched running Core version before opening the workspace', async () => {
  let requested = false;
  await assert.rejects(startCore({home:'/fixture',resources:'/missing',expectedVersion:'0.1.1rc68',command:{file:'integral',args:[]},runner:async()=>({contract_version:1,state:'ready',installation_id:'fixture',started:false,version:'0.1.1rc63+local10'}),request:async()=>{requested=true;return {ok:true}}}),/does not match the selected Integral version/);
  assert.equal(requested,false);
});

test('prewarm help drains non-JSON output and cancellation terminates its process', async () => {
  const child = fakeProcess();
  const result = runCli({ file: 'uv', args: [] }, ['--help'], {
    expectJson: false, spawnProcess: () => child,
  });
  child.stdout.emit('data', 'CLI help text');
  child.emit('close', 0);
  assert.equal(await result, true);
  const cancelled = fakeProcess(), controller = new AbortController();
  const pending = assert.rejects(runCli({ file: 'uv', args: [] }, ['--help'], {
    expectJson: false, signal: controller.signal, spawnProcess: () => cancelled,
  }), /cancelled/);
  controller.abort();
  assert.equal(cancelled.kills, 1);
  cancelled.emit('close', null);
  await pending;
});
test('100 percent is reached only after the live workspace readiness response', async () => {
  const phases = [];
  let release;
  const request = new Promise(resolve => { release = resolve; });
  const done = startCore({home: '/test/fresh', resources: '/missing', command: {file: 'integral', args: []},
    runner: async () => ({
      contract_version: 1, state: 'ready', installation_id: 'synthetic', started: true,
      deployment_profile: 'desktop_single_user', desktop_contract_version: 1,
      harness_provider_id: 'integral_native', runtime_contract_version: 1,
      supported_runtime_presets: ['local'], web_url: 'http://127.0.0.1:19006'
    }), request: async () => request,
    onProgress: (_status, phase) => phases.push(phase.completed),
  });
  await Promise.resolve();
  assert.deepEqual(phases, [0, 3]);
  release({ok: true, json: async () => ({runtime: {contract_version: 1, preset: 'local', identity: 'installation_owner'}})});
  await done;
  assert.deepEqual(phases, [0, 3, 4]);
});
