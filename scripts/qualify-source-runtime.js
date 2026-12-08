'use strict';
// Explicitly test a source-only desktop host against two verified, immutable
// bundle-resource snapshots. Does not package, install or publish anything.
const path = require('node:path');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const host = require('../packages/desktop-host/lib/core-runtime');
const { qualifyRuntime } = require('./qualify-runtime');
const { core } = require('../distribution.json');

async function main() {
  const [first, replacement] = process.argv.slice(2);
  assert(first && replacement, 'Provide two distinct disposable copies of verified bundle resources.');
  const resources = fs.realpathSync(first), replacementResources = fs.realpathSync(replacement);
  assert.notEqual(resources, replacementResources, 'The resource snapshots must be distinct.');
  assert.deepEqual(
    fs.readFileSync(path.join(resources, 'core/runtime.json')),
    fs.readFileSync(path.join(replacementResources, 'core/runtime.json')),
    'Replacement must be the same reviewed runtime artifact rather than an unqualified upgrade.',
  );
  for (const root of [resources, replacementResources]) {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'core/runtime.json'), 'utf8'));
    assert.equal(manifest.coreWheel, core.wheel_filename, 'Source qualification must use the pinned Core version.');
    // invocation independently validates the resource manifest, wheel and uv.
    host.invocation({ resources: root, command: '', prefix: '' });
  }
  const prewarm = host.prepareBundledCore({ resources });
  assert.equal(await prewarm.result, true, 'Source prewarm failed.');
  const qualificationHost = {
    ...host,
    async startCore(options) {
      const phases = [];
      const started = await host.startCore({ ...options, onProgress: (_label, phase) => phases.push(phase.completed) });
      assert.equal(started.version, core.version);
      assert.equal(phases[0], 0);
      assert.equal(phases.at(-1), 4);
      assert.equal(phases.filter(stage => stage === 4).length, 1);
      assert(phases.every((stage, index) => index === 0 || stage >= phases[index - 1]), 'Startup stages must be monotonic.');
      console.log('Verified selected Core and completed setup stages:', phases.join(','));
      return started;
    },
  };
  await qualifyRuntime(resources, { host: qualificationHost, expectedVersion: core.version, replacementResources });
  console.log('Source-only first setup and replacement-resource persistent restart qualification passed; not an installer or provider login test.');
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
