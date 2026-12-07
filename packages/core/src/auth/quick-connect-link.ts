import type { ServerInfo } from '../server';
import { compareVersions, parseVersion } from '../server/version';

/**
 * First jellyfin-web release whose Quick Connect page reads `?code=` and
 * fills the code in (react page, jellyfin-web d24b030 "Migrate quick connect
 * page to react", in 10.9.0; unchanged through 10.11.x, 12.x and 13.0).
 */
export const QUICK_CONNECT_CODE_PARAM_SINCE = '10.9.0';

/**
 * The server's own web client page where a signed-in user approves a Quick
 * Connect code, for a QR code a phone can open:
 * `{address}/web/#/quickconnect?code=123456`.
 *
 * jellyfin-web (10.9 → 13.0) routes with a hash router under `/web/` and
 * pre-fills the code from the `code` query parameter; the user still taps
 * "Authorize". A user who is not signed in in the phone's browser is sent to
 * the login page first and brought back to this URL afterwards (jellyfin-web
 * keeps it in `?url=`), the code included. For servers older than 10.9 the
 * page is linked without the code (the user types it).
 *
 * Privacy: the link carries only the server address the TV already uses and
 * the six-digit code that is shown on screen anyway. Never put the Quick
 * Connect secret, an access token or a user id into it.
 *
 * Returns `null` when a phone cannot open the address at all (loopback host
 * such as `localhost`, or an address that is not an http(s) URL).
 */
export function quickConnectApprovalUrl(
  server: Pick<ServerInfo, 'address' | 'version'>,
  code: string,
): string | null {
  let url: URL;
  try {
    url = new URL(server.address.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (isLoopbackHost(url.hostname)) return null;
  // Sub-path installs (`https://host/jellyfin`) keep their path; slashes are tidied.
  const path = url.pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '');
  const base = `${url.protocol}//${url.host}${path}/web/#/quickconnect`;
  const digits = code.replace(/[^0-9A-Za-z]/g, '');
  return digits && supportsCodeParam(server.version)
    ? `${base}?code=${encodeURIComponent(digits)}`
    : base;
}

function supportsCodeParam(version: string): boolean {
  // An unparseable version is treated as current (the minimum is 10.11 anyway).
  return (
    parseVersion(version) === null || compareVersions(version, QUICK_CONNECT_CODE_PARAM_SINCE) >= 0
  );
}

function isLoopbackHost(host: string): boolean {
  const h = host.toLowerCase();
  return (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h === '[::1]' ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)
  );
}
