// Assembles the Tizen widget directory from the apps/tv Tizen build and zips
// it into an UNSIGNED .wgt (a widget is a zip with config.xml at the root).
// Samsung TVs only install signed widgets: sign build/app (or re-sign the .wgt)
// with Tizen Studio and your own certificate profile, see apps/tizen/README.md.
//
//   pnpm build                          # or: pnpm package:tizen (does both)
//   pnpm --filter @cleanfin/tizen package
//
// Output: apps/tizen/dist/Cleanfin_<version>_unsigned.wgt and build/app/
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// The Tizen build of apps/tv (`vite build --mode tizen`: without hls.js).
const tvBuild = join(root, '..', 'tv', 'build', 'tizen');
const appDir = join(root, 'build', 'app');
const outDir = join(root, 'dist');

if (!existsSync(join(tvBuild, 'index.html'))) {
  console.error(`Missing ${tvBuild}/index.html – run \`pnpm build\` first.`);
  process.exit(1);
}

const config = readFileSync(join(root, 'config.xml'), 'utf8');
const version = /<widget\b[^>]*\sversion="([^"]+)"/.exec(config)?.[1];
if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`config.xml: missing or invalid widget version: ${String(version)}`);
  process.exit(1);
}

rmSync(join(root, 'build'), { recursive: true, force: true });
rmSync(outDir, { recursive: true, force: true });
mkdirSync(appDir, { recursive: true });
mkdirSync(outDir, { recursive: true });

// Web app (without source maps – they only bloat the package).
cpSync(tvBuild, appDir, { recursive: true, filter: (src) => !src.endsWith('.map') });
cpSync(join(root, 'config.xml'), join(appDir, 'config.xml'));
cpSync(join(root, 'assets', 'icon.png'), join(appDir, 'icon.png'));

// Samsung TV launcher icon: 512×423 PNG.
const icon = readFileSync(join(appDir, 'icon.png'));
if (
  icon.subarray(1, 4).toString('latin1') !== 'PNG' ||
  icon.readUInt32BE(16) !== 512 ||
  icon.readUInt32BE(20) !== 423
) {
  console.error('icon.png: expected a 512x423 PNG (pnpm --filter @cleanfin/webos icons)');
  process.exit(1);
}

/** @param {string} dir @returns {string[]} sorted paths relative to `dir` */
function listFiles(dir, prefix = '') {
  return readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((entry) =>
      entry.isDirectory()
        ? listFiles(join(dir, entry.name), `${prefix}${entry.name}/`)
        : [`${prefix}${entry.name}`],
    );
}

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

/** @param {Buffer} buf */
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Minimal deterministic zip writer (deflate, fixed 1980-01-01 timestamps).
 * @param {{ name: string, data: Buffer }[]} files
 */
function zip(files) {
  /** @type {Buffer[]} */
  const parts = [];
  /** @type {Buffer[]} */
  const central = [];
  let offset = 0;
  const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01
  for (const { name, data } of files) {
    const nameBuf = Buffer.from(name, 'utf8');
    const compressed = deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(0, 10); // time
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, nameBuf, compressed);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(0x0314, 4); // made by: Unix, 2.0
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt16LE(0, 12);
    entry.writeUInt16LE(DOS_DATE, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(compressed.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(nameBuf.length, 28);
    entry.writeUInt32LE((0o100644 << 16) >>> 0, 38); // external attrs: -rw-r--r--
    entry.writeUInt32LE(offset, 42);
    central.push(entry, nameBuf);
    offset += local.length + nameBuf.length + compressed.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, centralBuf, end]);
}

const names = listFiles(appDir);
// config.xml first, as Tizen Studio does.
names.sort((a, b) => (a === 'config.xml' ? -1 : b === 'config.xml' ? 1 : 0));
const wgt = join(outDir, `Cleanfin_${version}_unsigned.wgt`);
writeFileSync(wgt, zip(names.map((name) => ({ name, data: readFileSync(join(appDir, name)) }))));
console.log(`Tizen package (unsigned): ${wgt}`);
for (const name of names) console.log(`  ${name}`);
