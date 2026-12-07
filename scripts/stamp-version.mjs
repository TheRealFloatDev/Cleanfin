// Stamps a release version into every place the packages read it from:
//   node scripts/stamp-version.mjs v1.2.3        (or 1.2.3, or v1.2.3-rc.1)
//
// - package.json (root, apps/tv → Jellyfin client version, apps/webos,
//   apps/tizen): the full SemVer string
// - apps/webos/appinfo.json `version` and apps/tizen/config.xml widget
//   `version`: only `x.y.z` (neither platform accepts pre-release suffixes)
//
// Used by .github/workflows/release.yml; the stamped files are not committed.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const input = process.argv[2] ?? '';
const match = /^v?((\d+)\.(\d+)\.(\d+))(-[0-9A-Za-z.-]+)?$/.exec(input.trim());
if (!match) {
  console.error(`Usage: stamp-version.mjs v<major>.<minor>.<patch>[-pre]; got "${input}"`);
  process.exit(1);
}
const [, core = '', major = '', minor = '', patch = '', pre = ''] = match;
const full = core + pre;
const numbers = [major, minor, patch].map(Number);
if ([major, minor, patch].some((n) => n.length > 1 && n.startsWith('0'))) {
  console.error(`Version parts must not have leading zeros: ${core}`);
  process.exit(1);
}
// Tizen: {0-255}.{0-255}.{0-65535}.
if ((numbers[0] ?? 0) > 255 || (numbers[1] ?? 0) > 255 || (numbers[2] ?? 0) > 65535) {
  console.error(`Version ${core} exceeds the Tizen limits (255.255.65535)`);
  process.exit(1);
}

/** @param {string} file @param {(text: string) => string} edit */
function update(file, edit) {
  const path = join(root, file);
  const before = readFileSync(path, 'utf8');
  const after = edit(before);
  if (after === before && !before.includes(full) && !before.includes(core)) {
    console.error(`${file}: version not found`);
    process.exit(1);
  }
  writeFileSync(path, after);
  console.log(`${file}`);
}

/** @param {string} text @param {string} version */
const jsonVersion = (text, version) =>
  text.replace(/("version"\s*:\s*")[^"]*(")/, (_, a, b) => `${String(a)}${version}${String(b)}`);

for (const file of [
  'package.json',
  'apps/tv/package.json',
  'apps/webos/package.json',
  'apps/tizen/package.json',
]) {
  update(file, (text) => jsonVersion(text, full));
}
update('apps/webos/appinfo.json', (text) => jsonVersion(text, core));
update('apps/tizen/config.xml', (text) =>
  text.replace(
    /(<widget\b[^>]*\sversion=")[^"]*(")/,
    (_, a, b) => `${String(a)}${core}${String(b)}`,
  ),
);
console.log(`Stamped ${full} (TV packages: ${core})`);
