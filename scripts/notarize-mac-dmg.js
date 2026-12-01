'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { validateMacNotarization, releasePreparationEnv } = require('./signing-config');

function notarizationOptions(env) {
  validateMacNotarization(env);
  if (env.APPLE_ID) return { appleId: env.APPLE_ID, appleIdPassword: env.APPLE_APP_SPECIFIC_PASSWORD, teamId: env.APPLE_TEAM_ID };
  if (env.APPLE_API_KEY) return { appleApiKey: env.APPLE_API_KEY, appleApiKeyId: env.APPLE_API_KEY_ID, appleApiIssuer: env.APPLE_API_ISSUER };
  return { keychainProfile: env.APPLE_KEYCHAIN_PROFILE, ...(env.APPLE_KEYCHAIN ? { keychain: env.APPLE_KEYCHAIN } : {}) };
}

// Electron Builder signs the DMG but notarizes the application bundle. The disk
// image has its own Gatekeeper identity; submit and staple it separately.
async function notarizeMacDmg(file, { env = process.env, notarize = require('@electron/notarize').notarize, verify = execFileSync } = {}) {
  const dmg = path.resolve(file);
  if (path.extname(dmg) !== '.dmg' || !fs.lstatSync(dmg).isFile()) throw new Error('Require a regular signed Mac DMG.');
  const options = notarizationOptions(env);
  const subprocess = { stdio: 'ignore', env: releasePreparationEnv(env) };
  verify('codesign', ['--verify', '--strict', dmg], subprocess);
  try {
    await notarize({ appPath: dmg, ...options });
  } catch {
    // Do not expose provider errors that might contain credential material.
    throw new Error('Mac disk-image notarization failed. Inspect the approved notarization route.');
  }
  verify('codesign', ['--verify', '--strict', dmg], subprocess);
  verify('xcrun', ['stapler', 'validate', dmg], subprocess);
  verify('spctl', ['--assess', '--type', 'open', '--context', 'context:primary-signature', dmg], subprocess);
}

if (require.main === module) {
  if (process.platform !== 'darwin' || process.argv.length !== 3) {
    console.error('Usage on an approved macOS signing runner: node scripts/notarize-mac-dmg.js <signed.dmg>'); process.exitCode = 1;
  } else {
    notarizeMacDmg(process.argv[2]).then(() => console.log('Signed disk image notarized, stapled and accepted by Gatekeeper.')).catch(() => {
      console.error('Mac disk-image notarization or Gatekeeper verification failed. No release may be published.'); process.exitCode = 1;
    });
  }
}
module.exports = { notarizeMacDmg, notarizationOptions };
