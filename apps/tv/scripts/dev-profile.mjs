#!/usr/bin/env node
/**
 * DEVELOPMENT ONLY – signs in to a Jellyfin server and prints a Cleanfin
 * profile as JSON, for browser checks of screens behind the sign-in while
 * the onboarding is not available:
 *
 *   NODE_USE_ENV_PROXY=1 node apps/tv/scripts/dev-profile.mjs \
 *     --server https://demo.jellyfin.org/stable --user demo --password '' > /tmp/profile.json
 *
 * Inject it before the app starts (the DEV build reads `cleanfin.dev.profile`,
 * see `src/dev/dev-profile.ts`), e.g. with Playwright:
 *
 *   await context.addInitScript((p) => localStorage.setItem('cleanfin.dev.profile', p), json);
 *
 * Uses plain HTTP (the same requests as `@cleanfin/core`'s `fetchServerInfo` +
 * `authenticateByName`). The token is a real session on that server: keep
 * the output private and sign out on the server when done.
 */
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    server: { type: 'string', default: 'https://demo.jellyfin.org/stable' },
    user: { type: 'string', default: 'demo' },
    password: { type: 'string', default: '' },
    device: { type: 'string', default: 'cf-dev-script' },
  },
});

const address = values.server.replace(/\/+$/, '');
/** @param {string} [token] */
const auth = (token) =>
  `MediaBrowser Client="Cleanfin", Device="Cleanfin Dev", DeviceId="${values.device}", Version="0.0.0"` +
  (token ? `, Token="${token}"` : '');

/**
 * @template T
 * @param {string} path
 * @param {RequestInit & { headers?: Record<string, string> }} [init]
 * @returns {Promise<T>}
 */
async function request(path, init = {}) {
  const response = await fetch(`${address}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: auth(), ...init.headers },
  });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return /** @type {Promise<T>} */ (response.json());
}

/** @type {{ Id: string; ServerName: string; Version: string }} */
const info = await request('/System/Info/Public');
/** @type {{ ServerId?: string; AccessToken: string; User: { Id: string; Name: string; PrimaryImageTag?: string } }} */
const result = await request('/Users/AuthenticateByName', {
  method: 'POST',
  body: JSON.stringify({ Username: values.user, Pw: values.password }),
});

const serverId = result.ServerId ?? info.Id;
const profile = {
  id: `${serverId}:${result.User.Id}`,
  server: { id: serverId, name: info.ServerName, address, version: info.Version },
  user: {
    id: result.User.Id,
    name: result.User.Name,
    ...(result.User.PrimaryImageTag ? { primaryImageTag: result.User.PrimaryImageTag } : {}),
  },
  accessToken: result.AccessToken,
  lastUsedAt: Date.now(),
};
process.stdout.write(`${JSON.stringify(profile)}\n`);
