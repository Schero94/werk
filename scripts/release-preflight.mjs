// Actions passes presence flags so signing credentials stay in the Mac job.
if (process.argv.length > 2) throw new Error('Unexpected release arguments.');

const mac = [
  'MAC_CERTIFICATE_P12_BASE64',
  'MAC_CERTIFICATE_PASSWORD',
  'APPLE_ID',
  'APPLE_APP_SPECIFIC_PASSWORD',
  'APPLE_TEAM_ID',
];

// The app publishes the mirror release and opens the version bump PR.
const app = ['N8N_RELEASE_HELPER_APP_ID', 'N8N_RELEASE_HELPER_PRIVATE_KEY'];

const cloud = ['GCP_WORKLOAD_IDENTITY_PROVIDER', 'GCP_RELEASE_SERVICE_ACCOUNT'];
const TARGET = process.env.TARGET === 'mac' ? 'desktop' : process.env.TARGET;

if (!['all', 'desktop', 'cloud'].includes(TARGET)) {
  throw new Error(
    'Expected a release target of all, desktop (alias: mac) or cloud.',
  );
}

const required = [
  ...app,
  ...(TARGET !== 'cloud' ? mac : []),
  ...(TARGET !== 'desktop' ? cloud : []),
];

const missing = required.filter(name => process.env[`HAS_${name}`] !== 'true');

if (missing.length) {
  console.error(
    `::error::Missing release configuration for ${TARGET} - ${missing.join(', ')}`,
  );

  process.exit(1);
}
