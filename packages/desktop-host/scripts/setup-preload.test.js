'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

test('setup preload renders exact completed stages and hides progress on failure', () => {
  const elements = new Map();
  for (const name of ['[role="status"]', 'progress', '#setup-count', '#setup-recovery', '#setup-error', '#setup-retry', '#setup-copy']) {
    elements.set(name, { addEventListener(){}, focus(){} });
  }
  let handler, ready;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../lib/setup-preload.js'), 'utf8'), {
    require: () => ({ ipcRenderer: { on(_name, callback){ handler = callback; } } }),
    window: { addEventListener(_name, callback){ ready = callback; } },
    document: { querySelector: name => elements.get(name) },
    Number,
  });
  ready();
  handler({}, {status:'Preparing database', completed:1, total:4});
  assert.equal(elements.get('progress').value, 1);
  assert.equal(elements.get('progress').max, 4);
  assert.equal(elements.get('#setup-count').textContent, '1 of 4 stages completed');
  handler({}, {status:'Checking readiness', completed:3, total:4});
  assert.equal(elements.get('progress').value, 3);
  handler({}, {status:'Stopped', message:'Could not start'});
  assert.equal(elements.get('progress').hidden, true);
  assert.equal(elements.get('#setup-count').hidden, true);
  assert.equal(elements.get('#setup-recovery').hidden, false);
  handler({}, {status:'Retrying', completed:0, total:4});
  assert.equal(elements.get('progress').value, 0);
  assert.equal(elements.get('progress').hidden, false);
  assert.equal(elements.get('#setup-count').hidden, false);
  handler({}, {status:'Ready', completed:4, total:4});
  assert.equal(elements.get('progress').value, 4);
});
