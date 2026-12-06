// Screenshots of the preview gallery at 1920×1080.
// Start `pnpm --filter @cleanfin/ui dev` first, then:
//   node scripts/screenshots.mjs [baseUrl] [outDir]
// Uses a globally installed Playwright (not a dependency of this package).
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const here = dirname(fileURLToPath(import.meta.url));
const base = process.argv[2] ?? 'http://localhost:5180';
const outDir = resolve(process.argv[3] ?? join(here, '..', 'preview', 'screenshots'));
mkdirSync(outDir, { recursive: true });

/** name, hash, key presses after load. The first four are the committed set. */
const SHOTS = [
  ['01-home-hero', 'home&clean', []],
  ['02-home-rows', 'home&clean', ['ArrowDown', 'ArrowRight']],
  ['03-components', 'components&clean', []],
  ['04-tokens', 'tokens&clean', []],
  ['05-motion-detail', 'motion&clean', ['Enter']],
];
// SHOTS=03,05 selects by name fragment; default: the committed four.
const only = process.env.SHOTS ? process.env.SHOTS.split(',') : ['01', '02', '03', '04'];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
page.on('console', (msg) => {
  if (msg.type() === 'error') console.error(`[console] ${msg.text()}`);
});
page.on('pageerror', (err) => console.error(`[pageerror] ${err.message}`));

for (const [name, hash, keys] of SHOTS) {
  if (only && !only.some((o) => name.includes(o))) continue;
  await page.goto(`${base}/preview/#${hash}`);
  await page.reload();
  await page.waitForTimeout(1200);
  for (const key of keys) {
    await page.keyboard.press(key);
    await page.waitForTimeout(250);
  }
  await page.waitForTimeout(1300);
  const file = join(outDir, `${name}.png`);
  await page.screenshot({ path: file });
  console.log(file);
}

await browser.close();
