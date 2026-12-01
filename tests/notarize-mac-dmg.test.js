'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { notarizeMacDmg, notarizationOptions } = require('../scripts/notarize-mac-dmg');

test('disk image uses the same approved notarization credential routes', () => {
  assert.deepEqual(notarizationOptions({ APPLE_KEYCHAIN_PROFILE: 'test', APPLE_KEYCHAIN: '/private/keychain' }), { keychainProfile: 'test', keychain: '/private/keychain' });
  assert.deepEqual(notarizationOptions({ APPLE_ID: 'test', APPLE_APP_SPECIFIC_PASSWORD: 'test-only', APPLE_TEAM_ID: 'test-team' }), { appleId: 'test', appleIdPassword: 'test-only', teamId: 'test-team' });
  assert.deepEqual(notarizationOptions({ APPLE_API_KEY: '/test.p8', APPLE_API_KEY_ID: 'test-key', APPLE_API_ISSUER: 'test-issuer' }), { appleApiKey: '/test.p8', appleApiKeyId: 'test-key', appleApiIssuer: 'test-issuer' });
  assert.throws(() => notarizationOptions({ APPLE_ID: 'incomplete' }));
});

test('signed disk image is independently submitted, validated, and assessed before distribution', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'one-dmg-test-'));
  try {
    const dmg = path.join(dir, 'test.dmg'); fs.writeFileSync(dmg, 'synthetic media');
    const calls = [];
    const env = { PATH: '/tools', APPLE_KEYCHAIN_PROFILE: 'test-only' };
    const verify = (tool, args, options) => { assert.deepEqual(options.env, { PATH: '/tools' }); calls.push([tool,...args]); };
    const notarize = async opts => { assert.deepEqual(opts, {appPath:dmg,keychainProfile:'test-only'}); calls.push(['notarize']); };
    await notarizeMacDmg(dmg, {env, verify, notarize});
    assert.deepEqual(calls.map(x=>x[0]), ['codesign','notarize','codesign','xcrun','spctl']);
    await assert.rejects(notarizeMacDmg(dmg, {env, verify, notarize: async()=>{throw Error('synthetic failure');}}), /notarization failed/);
    await assert.rejects(notarizeMacDmg(dmg, {env, notarize, verify: (tool)=>{if(tool==='spctl')throw Error('Gatekeeper rejected');}}), /Gatekeeper rejected/);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
