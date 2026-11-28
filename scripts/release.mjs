// Single-command release for n8n Loop: releases cloud server + web first, then macOS desktop, with the same version.
// Version is resolved once from apps/desktop/package.json (patch by default, or minor / major / x.y.z).
//
// Usage:
//   pnpm release                     # patch bump (e.g. 0.1.39 -> 0.1.40): cloud then Mac
//   pnpm release minor               # minor bump: cloud then Mac
//   pnpm release 0.1.40              # explicit version: cloud then Mac
//   pnpm release --cloud-only        # cloud server + web only (uses current version unless bump/version given)
//   pnpm release --mac-only          # macOS desktop only (same as apps/desktop pnpm release:mac)
//   pnpm release --target=gke        # deploy cloud to legacy n8n-model-training GKE (default: cloud-run)
//   pnpm release --no-infra-pr       # skip opening the n8n-io/model-training tfvars sync PR (gke target only)
//   pnpm release --dry-run           # run preflight checks for cloud and Mac without publishing
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const releasesRepo = 'riqwan/loop-releases';
const notaryProfile = process.env.APPLE_KEYCHAIN_PROFILE || 'rokura-notary';

const args = process.argv.slice(2);
const positional = [];
let cloudOnly = false;
let macOnly = false;
let noInfraPr = false;
let dryRun = false;
let target = null;

for (let i = 0; i < args.length; i++) {
  const arg = args[i];

  if (arg === '--cloud-only') {
    cloudOnly = true;
  } else if (arg === '--mac-only') {
    macOnly = true;
  } else if (arg === '--no-infra-pr') {
    noInfraPr = true;
  } else if (arg === '--dry-run') {
    dryRun = true;
  } else if (arg === '--target') {
    target = args[++i] ?? '';
  } else if (arg.startsWith('--target=')) {
    target = arg.slice('--target='.length);
  } else if (arg.startsWith('--')) {
    console.error(`Unknown option: ${arg}`);
    process.exit(1);
  } else {
    positional.push(arg);
  }
}

if (cloudOnly && macOnly) {
  console.error('Pass at most one of --cloud-only or --mac-only.');
  process.exit(1);
}

const runCloud = !macOnly;
const runMac = !cloudOnly;

const works = (cmd, cmdArgs) => {
  try {
    execFileSync(cmd, cmdArgs, {stdio: 'ignore'});

    return true;
  } catch {
    return false;
  }
};

const run = (cmd, cmdArgs, cwd = repoRoot) => {
  console.log(`\n$ ${cmd} ${cmdArgs.join(' ')}`);
  execFileSync(cmd, cmdArgs, {cwd, stdio: 'inherit'});
};

const nextVersion = (current, kind) => {
  const [major, minor, patch] = current.split('.').map(Number);

  if (kind === 'major') return `${major + 1}.0.0`;
  if (kind === 'minor') return `${major}.${minor + 1}.0`;
  if (kind === 'patch') return `${major}.${minor}.${patch + 1}`;

  return kind;
};

// Resolve target version once from apps/desktop/package.json so cloud and Mac share it.
const desktopPkgPath = join(repoRoot, 'apps/desktop/package.json');
const desktopPkg = JSON.parse(readFileSync(desktopPkgPath, 'utf8'));
const bump = positional[0] ?? (cloudOnly ? desktopPkg.version : 'patch');
const version = nextVersion(desktopPkg.version, bump);

if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`Not a version or bump: ${bump}`);
  process.exit(1);
}

// Preflight everything up front so a missing Mac credential never leaves cloud half-released.
if (runMac) {
  if (
    !works('xcrun', [
      'notarytool',
      'history',
      '--keychain-profile',
      notaryProfile,
    ])
  ) {
    console.error(
      `No notary credentials under keychain profile "${notaryProfile}". Run once:\n` +
        `  xcrun notarytool store-credentials ${notaryProfile} --apple-id <apple-id> --team-id GRHFXT3RL9`,
    );

    process.exit(1);
  }

  if (!works('gh', ['auth', 'status'])) {
    console.error('The GitHub CLI is not signed in. Run once: gh auth login');
    process.exit(1);
  }

  if (works('gh', ['release', 'view', `v${version}`, '--repo', releasesRepo])) {
    console.error(`v${version} is already released. Pick a higher version.`);
    process.exit(1);
  }
}

console.log(
  `n8n Loop release ${desktopPkg.version} -> ${version} ` +
    `(${[runCloud && 'cloud', runMac && 'mac'].filter(Boolean).join(' + ')})`,
);

if (runCloud) {
  const cloudArgs = [
    join(repoRoot, 'apps/server/scripts/release-cloud.mjs'),
    version,
  ];

  if (target) cloudArgs.push(`--target=${target}`);
  if (noInfraPr) cloudArgs.push('--no-infra-pr');
  if (dryRun) cloudArgs.push('--dry-run');

  run(process.execPath, cloudArgs);
}

if (runMac) {
  if (dryRun) {
    console.log(`\nDry run: Mac preflight passed for v${version}.`);
  } else {
    run(
      process.execPath,
      [join(repoRoot, 'apps/desktop/scripts/release-mac.mjs'), version],
      join(repoRoot, 'apps/desktop'),
    );
  }
}
