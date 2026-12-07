/** Oldest Jellyfin server version Cleanfin supports. */
export const MIN_SERVER_VERSION = '10.11.0';

interface ParsedVersion {
  readonly numbers: readonly number[];
  /** Pre-release label (`rc1`, `beta.2`) or `''` for releases. */
  readonly prerelease: string;
}

/**
 * Parses `10.11.2`, `v10.11.0-rc3`, `10.11.0.0`, `12.4` …; returns `null` for
 * anything without a leading numeric component.
 */
export function parseVersion(version: string): ParsedVersion | null {
  const match = /^\s*v?(\d+(?:\.\d+)*)(?:[-+ ]?([0-9A-Za-z.-]*))?/.exec(version);
  if (!match?.[1]) return null;
  const numbers = match[1].split('.').map((part) => parseInt(part, 10));
  const label = match[2] ?? '';
  // Build metadata ("+abc") is not a pre-release.
  const prerelease = version.includes('+') && !version.includes('-') ? '' : label;
  return { numbers, prerelease };
}

/**
 * Compares two version strings numerically (`10.9.0 < 10.10.0 < 10.11.0`);
 * missing components count as 0 and a pre-release sorts before its release.
 * Unparseable versions sort before everything else.
 */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return pa ? 1 : pb ? -1 : 0;
  const length = Math.max(pa.numbers.length, pb.numbers.length);
  for (let i = 0; i < length; i += 1) {
    const diff = (pa.numbers[i] ?? 0) - (pb.numbers[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  if (pa.prerelease === pb.prerelease) return 0;
  if (pa.prerelease === '') return 1;
  if (pb.prerelease === '') return -1;
  return pa.prerelease.localeCompare(pb.prerelease, 'en', { numeric: true }) < 0 ? -1 : 1;
}

/** True if `version` is at least {@link MIN_SERVER_VERSION}. */
export function isSupportedServerVersion(version: string): boolean {
  return parseVersion(version) !== null && compareVersions(version, MIN_SERVER_VERSION) >= 0;
}
