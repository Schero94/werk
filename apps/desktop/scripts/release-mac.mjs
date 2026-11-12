// Builds a signed, notarized and stapled macOS DMG, then checks it with Gatekeeper.
// One-time setup: xcrun notarytool store-credentials rokura-notary --apple-id <id> --team-id GRHFXT3RL9
// Run with `pnpm release:mac`. Override the profile with APPLE_KEYCHAIN_PROFILE.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const profile = process.env.APPLE_KEYCHAIN_PROFILE || 'rokura-notary';
const {version} = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const dmg = join(root, 'dist', `n8n-Loop-${version}-mac.dmg`);
const app = join(root, 'dist', 'mac-arm64', 'n8n Loop.app');

const run = (cmd, args, env = {}) => {
  console.log(`\n$ ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, {
    cwd: root,
    stdio: 'inherit',
    env: {...process.env, ...env},
  });
};

try {
  execFileSync(
    'xcrun',
    ['notarytool', 'history', '--keychain-profile', profile],
    {stdio: 'ignore'},
  );
} catch {
  console.error(
    `No notary credentials under keychain profile "${profile}". Run once:\n` +
      `  xcrun notarytool store-credentials ${profile} --apple-id <apple-id> --team-id GRHFXT3RL9`,
  );

  process.exit(1);
}

// Builds, signs and notarizes the app, then signs the DMG (dmg.sign in electron-builder.yml).
run('pnpm', ['exec', 'electron-vite', 'build']);
run('pnpm', ['exec', 'electron-builder', '--mac'], {
  APPLE_KEYCHAIN_PROFILE: profile,
});

// The DMG is a separate artifact: notarize and staple it so it passes offline Gatekeeper checks.
run('xcrun', [
  'notarytool',
  'submit',
  dmg,
  '--keychain-profile',
  profile,
  '--wait',
]);
run('xcrun', ['stapler', 'staple', dmg]);

run('spctl', ['-a', '-vv', '-t', 'exec', app]);
run('spctl', ['-a', '-vv', '-t', 'install', dmg]);
console.log(`\nReady: ${dmg}`);
