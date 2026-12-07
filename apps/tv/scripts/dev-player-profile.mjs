// Development helper: signs in to a Jellyfin server with the core client and
// prints the storage entries of a ready profile, for browser tests of the
// player (Playwright `addInitScript`, or paste into the DevTools console).
//
//   node scripts/dev-player-profile.mjs [server] [user] [password]
//   default: https://demo.jellyfin.org/stable, user "demo", empty password
//
// Output (JSON): { storage: { "cleanfin:deviceId": …, "cleanfin:cleanfin.profiles": … },
//                  profileId, serverVersion }
// Then open the dev server with `?devProfile=<profileId>&devPlayer=<itemId>`.
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const [server = 'https://demo.jellyfin.org/stable', user = 'demo', password = ''] =
  process.argv.slice(2);

// Untyped on purpose: the root tsconfig would otherwise check core's sources.
/** @type {{ module: any }} */
const { module: core } = await runnerImport(
  fileURLToPath(new URL('../../../packages/core/src/index.ts', import.meta.url)),
);

const device = { deviceId: `cf-${randomBytes(16).toString('hex')}`, deviceName: 'Cleanfin Dev' };
const client = { name: 'Cleanfin', version: '0.0.0-dev' };

const info = await core.connectToServer(server, { device, client });
const api = core.createApiClient({ address: info.address, device, client });
const auth = await core.authenticateByName(api, user, password);
const profile = core.createProfile(info, auth);

/** In-memory key-value storage with the platform's key prefix. */
/** @type {Map<string, string>} */
const entries = new Map();
const storage = {
  get: (/** @type {string} */ key) => entries.get(key) ?? null,
  set: (/** @type {string} */ key, /** @type {string} */ value) => {
    entries.set(key, value);
  },
  remove: (/** @type {string} */ key) => {
    entries.delete(key);
  },
};
const store = core.createProfileStore(storage);
store.saveProfile(profile);

const PREFIX = 'cleanfin:';
/** @type {{ storage: Record<string, string>; profileId: string; serverVersion: string }} */
const result = {
  storage: { [`${PREFIX}deviceId`]: device.deviceId },
  profileId: profile.id,
  serverVersion: info.version,
};
for (const [key, value] of entries) result.storage[PREFIX + key] = value;
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
