// JPEG screenshots (quality 80) of the preview gallery at 1920×1080.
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

/**
 * name, hash, steps after load. A step is a key name, `hold:Key:ms` (key held
 * down, e.g. long OK), `wait:ms`, `type:text` (physical keyboard) or
 * `move:x,y` (pointer).
 */
const SHOTS = [
  ['01-home-hero', 'home&clean', []],
  ['02-home-rows', 'home&clean', ['ArrowDown', 'ArrowRight']],
  ['03-components', 'components&clean', []],
  ['04-tokens', 'tokens&clean', []],
  ['05-motion-detail', 'motion&clean', ['Enter']],
  // Interactive demo (page "App"): TopBar, hero, RailList, Grid, Sheet, keyboard.
  ['06-app-home', 'app&clean', []],
  [
    '07-app-rows',
    'app&clean',
    ['ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'wait:900'],
  ],
  ['08-app-context-sheet', 'app&clean', ['ArrowDown', 'ArrowDown', 'ArrowRight', 'hold:Enter:800']],
  ['09-app-grid', 'app&clean&tab=movies', ['ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowRight']],
  [
    '10-app-keyboard',
    'app&clean&tab=search',
    ['ArrowDown', 'ArrowDown', 'ArrowRight', 'type:Matrix', 'wait:600'],
  ],
  ['11-app-pointer', 'app&clean', ['move:960,500', 'move:1700,820', 'move:1860,850']],
  [
    '12-app-profile',
    'app&clean',
    ['ArrowUp', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'Enter'],
  ],
];
// SHOTS=03,05 selects by name fragment; default: all.
const only = process.env.SHOTS ? process.env.SHOTS.split(',') : null;

async function step(page, s) {
  const [kind, ...rest] = s.split(':');
  if (kind === 'hold') {
    await page.keyboard.down(rest[0]);
    await page.waitForTimeout(Number(rest[1]));
    await page.keyboard.up(rest[0]);
  } else if (kind === 'wait') {
    await page.waitForTimeout(Number(rest[0]));
  } else if (kind === 'type') {
    await page.keyboard.type(rest.join(':'), { delay: 60 });
  } else if (kind === 'move') {
    const [x, y] = rest[0].split(',').map(Number);
    await page.mouse.move(x, y, { steps: 4 });
  } else {
    await page.keyboard.press(s);
  }
  await page.waitForTimeout(250);
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
page.on('console', (msg) => {
  if (msg.type() === 'error') console.error(`[console] ${msg.text()}`);
});
page.on('pageerror', (err) => console.error(`[pageerror] ${err.message}`));

for (const [name, hash, steps] of SHOTS) {
  if (only && !only.some((o) => name.includes(o))) continue;
  // Fresh page per shot: the pointer position and input mode must not leak.
  await page.mouse.move(0, 0);
  await page.goto(`${base}/preview/#${hash}`);
  await page.reload();
  await page.waitForTimeout(1200);
  for (const s of steps) await step(page, s);
  await page.waitForTimeout(1300);
  const file = join(outDir, `${name}.jpg`);
  await page.screenshot({ path: file, type: 'jpeg', quality: 80 });
  console.log(file);
}

await browser.close();
