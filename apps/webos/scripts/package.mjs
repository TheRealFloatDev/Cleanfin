// Assembles the webOS app directory from the apps/tv build and packages it
// into an .ipk with ares-package (@webos-tools/cli).
//
//   pnpm --filter @cleanfin/tv build   # or: pnpm package:webos (does both)
//   pnpm --filter @cleanfin/webos package
//
// Output: apps/webos/dist/dev.cleanfin.app_<version>_all.ipk
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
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
console.log(`webOS package: ${join(outDir, ipks[0] ?? '')}`);
