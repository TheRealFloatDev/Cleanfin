/** Jellyfin's default HTTP port. */
export const DEFAULT_HTTP_PORT = 8096;
/** Jellyfin's default HTTPS port. */
export const DEFAULT_HTTPS_PORT = 8920;

/**
 * Normalises a full URL to Cleanfin's canonical server address:
 * lowercase scheme/host, default ports dropped, no query/hash, no trailing
 * slash, and a pasted web-UI path (`/web`, `/web/index.html#…`) removed.
 * Returns `null` for invalid or non-http(s) URLs.
 */
export function normalizeServerAddress(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (!parsed.hostname) return null;
  let path = parsed.pathname.replace(/\/{2,}/g, '/');
  path = path.replace(/\/web(?:\/(?:index\.html)?)?$/i, '');
  path = path.replace(/\/+$/, '');
  // URL already lowercases scheme/host and drops default ports (80/443).
  return `${parsed.protocol}//${parsed.host}${path}`;
}

/**
 * Turns free-form user input (`192.168.1.10`, `media.example.com/jellyfin`,
 * `http://nas:8096/`, `[::1]:8096`) into server addresses to probe, most
 * likely first. Returns `[]` if the input cannot be a server address.
 *
 * - Input with a scheme is tried as typed; without an explicit port, the
 *   matching Jellyfin default port (8096 for http, 8920 for https) follows.
 * - Without a scheme, LAN-style hosts (IP literals, `localhost`, single-label
 *   names, `*.local`, `*.lan`, `*.home.arpa`) try plain HTTP on 8096 first;
 *   public host names try HTTPS first.
 * - An explicit port decides the scheme order: 8920/443 → https first, else http first.
 */
export function getServerAddressCandidates(input: string): string[] {
  const trimmed = input.trim();
  if (!trimmed) return [];

  const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\//i.exec(trimmed);
  if (schemeMatch) {
    const scheme = schemeMatch[1]?.toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') return [];
    const typed = normalizeServerAddress(trimmed);
    if (!typed) return [];
    const candidates = [typed];
    if (!hasExplicitPort(trimmed.slice(schemeMatch[0].length))) {
      const port = scheme === 'http' ? DEFAULT_HTTP_PORT : DEFAULT_HTTPS_PORT;
      const withPort = withDefaultPort(typed, port);
      if (withPort) candidates.push(withPort);
    }
    return unique(candidates);
  }

  const rest = trimmed.replace(/^\/+/, '');
  const httpTyped = normalizeServerAddress(`http://${rest}`);
  const httpsTyped = normalizeServerAddress(`https://${rest}`);
  if (!httpTyped || !httpsTyped) return [];

  if (hasExplicitPort(rest)) {
    const port = explicitPort(rest);
    const httpsFirst = port === DEFAULT_HTTPS_PORT || port === 443;
    return unique(httpsFirst ? [httpsTyped, httpTyped] : [httpTyped, httpsTyped]);
  }

  const httpDefault = withDefaultPort(httpTyped, DEFAULT_HTTP_PORT);
  const httpsDefault = withDefaultPort(httpsTyped, DEFAULT_HTTPS_PORT);
  const host = new URL(httpTyped).hostname;
  const ordered = isLocalHost(host)
    ? [httpDefault, httpTyped, httpsDefault, httpsTyped]
    : [httpsTyped, httpTyped, httpDefault, httpsDefault];
  return unique(ordered.filter((c): c is string => c !== null));
}

function authorityOf(withoutScheme: string): string {
  const end = withoutScheme.search(/[/?#]/);
  const authority = end === -1 ? withoutScheme : withoutScheme.slice(0, end);
  const at = authority.lastIndexOf('@');
  return at === -1 ? authority : authority.slice(at + 1);
}

function explicitPort(withoutScheme: string): number | null {
  const authority = authorityOf(withoutScheme);
  const match = /:(\d+)$/.exec(authority);
  // `[::1]` has colons but no port unless the bracket is followed by `:port`.
  if (!match?.[1] || (authority.startsWith('[') && !/\]:\d+$/.test(authority))) return null;
  return parseInt(match[1], 10);
}

function hasExplicitPort(withoutScheme: string): boolean {
  return explicitPort(withoutScheme) !== null;
}

function withDefaultPort(address: string, port: number): string | null {
  try {
    const url = new URL(address);
    url.port = String(port);
    return normalizeServerAddress(url.toString());
  } catch {
    return null;
  }
}

/**
 * Whether a URL host name (as `URL.hostname` gives it, IPv6 in brackets)
 * belongs to the local network: `localhost`, single-label names, `*.local`,
 * `*.lan`, `*.home`, `*.internal`, `*.home.arpa`, private/loopback/link-local
 * IPv4 (10/8, 172.16/12, 192.168/16, 127/8, 169.254/16, CGNAT 100.64/10 as
 * used by Tailscale) and IPv6 (::1, fc00::/7, fe80::/10). Plain http to these
 * is accepted without asking; to anything else it needs consent.
 */
export function isLocalNetworkHost(host: string): boolean {
  const h = host.toLowerCase();
  if (h.startsWith('[')) {
    const ip = h.slice(1, -1);
    return ip === '::1' || /^f[cd][0-9a-f]{0,2}:/.test(ip) || /^fe[89ab][0-9a-f]?:/.test(ip);
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    return (
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (!h.includes('.')) return true;
  return /\.(local|lan|home|internal|home\.arpa)$/.test(h);
}

/** Candidate ordering only: any IP literal is tried with plain http first. */
function isLocalHost(host: string): boolean {
  const h = host.toLowerCase();
  if (h === 'localhost' || h.startsWith('[')) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true;
  if (!h.includes('.')) return true;
  return /\.(local|lan|home|internal|home\.arpa)$/.test(h);
}

function unique(values: string[]): string[] {
  return values.filter((value, index) => values.indexOf(value) === index);
}
