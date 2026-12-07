// Assembles the webOS app directory from the apps/tv build and packages it
// into an .ipk with ares-package (@webos-tools/cli).
//
//   pnpm --filter @cleanfin/tv build   # or: pnpm package:webos (does both)
//   pnpm --filter @cleanfin/webos package
//
// Output: apps/webos/dist/dev.cleanfin.app_<version>_all.ipk
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const appId = /** @type {{ id: string }} */ (
  JSON.parse(readFileSync(join(root, 'appinfo.json'), 'utf8'))
).id;
// The webOS build of apps/tv (`vite build --mode webos`: without hls.js).
const tvDist = join(root, '..', 'tv', 'build', 'webos');
const appDir = join(root, 'build', 'app');
const outDir = join(root, 'dist');

if (!existsSync(join(tvDist, 'index.html'))) {
  console.error(`Missing ${tvDist}/index.html – run \`pnpm build\` first.`);
  process.exit(1);
}

rmSync(join(root, 'build'), { recursive: true, force: true });
rmSync(outDir, { recursive: true, force: true });
mkdirSync(appDir, { recursive: true });
mkdirSync(outDir, { recursive: true });

// Web app (without source maps – they only bloat the .ipk).
cpSync(tvDist, appDir, { recursive: true, filter: (src) => !src.endsWith('.map') });
cpSync(join(root, 'appinfo.json'), join(appDir, 'appinfo.json'));
for (const icon of readdirSync(join(root, 'assets'))) {
  cpSync(join(root, 'assets', icon), join(appDir, icon));
}

const require = createRequire(import.meta.url);
const aresPackage = join(
  dirname(require.resolve('@webos-tools/cli/package.json')),
  'bin',
  'ares-package.js',
);
execFileSync(process.execPath, [aresPackage, '--no-minify', '--outdir', outDir, appDir], {
  stdio: 'inherit',
});

const ipks = readdirSync(outDir).filter((f) => f.endsWith('.ipk'));
if (ipks.length !== 1) {
  console.error(`Expected one .ipk in ${outDir}, found: ${ipks.join(', ') || 'none'}`);
  process.exit(1);
}
const ipk = join(outDir, ipks[0] ?? '');

// --- Inspect the .ipk: an `ar` archive (debian-binary, control.tar.gz,
// data.tar.gz). List the app files and fail on anything that must not ship.

/** @param {Buffer} buf @returns {Map<string, Buffer>} */
function readAr(buf) {
  if (buf.subarray(0, 8).toString('latin1') !== '!<arch>\n') throw new Error('not an ar archive');
  const members = new Map();
  let pos = 8;
  while (pos + 60 <= buf.length) {
    const name = buf
      .subarray(pos, pos + 16)
      .toString('latin1')
      .trim()
      .replace(/\/$/, '');
    const size = parseInt(
      buf
        .subarray(pos + 48, pos + 58)
        .toString('latin1')
        .trim(),
      10,
    );
    members.set(name, buf.subarray(pos + 60, pos + 60 + size));
    pos += 60 + size + (size % 2);
  }
  return members;
}

/** @param {Buffer} buf @returns {{ name: string, size: number, data: Buffer }[]} regular files of a tar */
function readTar(buf) {
  const files = [];
  let pos = 0;
  let longName = '';
  while (pos + 512 <= buf.length) {
    const header = buf.subarray(pos, pos + 512);
    if (header.every((b) => b === 0)) break;
    const field = (/** @type {number} */ start, /** @type {number} */ len) =>
      header
        .subarray(start, start + len)
        .toString('utf8')
        .replace(/\0.*$/s, '');
    const size = parseInt(field(124, 12).trim() || '0', 8);
    const type = field(156, 1);
    const prefix = field(345, 155);
    const name = longName || (prefix ? `${prefix}/${field(0, 100)}` : field(0, 100));
    longName = '';
    const body = buf.subarray(pos + 512, pos + 512 + size);
    if (type === 'L') longName = body.toString('utf8').replace(/\0.*$/s, '');
    else if (type === '0' || type === '')
      files.push({ name: name.replace(/^\.\//, ''), size, data: body });
    pos += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

const members = readAr(readFileSync(ipk));
const data = members.get('data.tar.gz');
if (!members.has('control.tar.gz') || !data) {
  console.error(`${ipk}: unexpected structure: ${[...members.keys()].join(', ')}`);
  process.exit(1);
}
const files = readTar(gunzipSync(data));
/** @type {{ name: string }[]} */
const forbidden = files.filter((f) => /\.map$|\.md$|screenshots\//.test(f.name));
const appPrefix = `usr/palm/applications/${appId}/`;
for (const required of ['appinfo.json', 'index.html']) {
  if (!files.some((f) => f.name === appPrefix + required))
    forbidden.push({ name: `missing ${appPrefix}${required}` });
}
// Launcher icons and splash in the sizes of LG's appinfo.json reference. The
// icons must have an alpha channel (colour type 6, RGBA): they bring no tile,
// the launcher fills it with iconColor (scripts/render-icons.mjs).
/** @type {Array<[file: string, width: number, height: number, rgba: boolean]>} */
const images = [
  ['icon.png', 80, 80, true],
  ['largeIcon.png', 130, 130, true],
  ['splash.png', 1920, 1080, false],
];
for (const [image, width, height, rgba] of images) {
  const png = files.find((f) => f.name === appPrefix + image)?.data;
  if (!png) {
    forbidden.push({ name: `missing ${appPrefix}${image}` });
  } else if (png.subarray(1, 4).toString('latin1') !== 'PNG') {
    forbidden.push({ name: `${appPrefix}${image}: not a PNG` });
  } else if (png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== height) {
    forbidden.push({
      name: `${appPrefix}${image}: ${String(png.readUInt32BE(16))}x${String(png.readUInt32BE(20))}, expected ${String(width)}x${String(height)}`,
    });
  } else if (rgba && png[25] !== 6) {
    forbidden.push({
      name: `${appPrefix}${image}: no alpha channel (PNG colour type ${String(png[25])})`,
    });
  }
}
console.log(`webOS package: ${ipk} (${String(statSync(ipk).size)} B)`);
for (const f of files) console.log(`  ${String(f.size).padStart(9)}  ${f.name}`);
if (forbidden.length > 0) {
  console.error(`Package check failed:\n  ${forbidden.map((f) => f.name).join('\n  ')}`);
  process.exit(1);
}
