// Launcher icons and splash screen of the TV packages, from the brand files in
// assets/brand/ (see assets/brand/BRAND.md):
//
//   pnpm --filter @cleanfin/webos icons
//
// Writes
//   apps/webos/assets/icon.png        80×80      icon.svg
//   apps/webos/assets/largeIcon.png   130×130    icon.svg
//   apps/webos/assets/splash.png      1920×1080  mark.svg, 300 px high, centred on #000
//   apps/tizen/assets/icon.png        512×423    icon.svg, tile widened to 512×423
//
// A PNG of exactly the right size in assets/brand/png/ (the designer's export)
// is copied as it is; only what is missing there is rendered from the SVGs, in
// Playwright's Chromium (not a dependency of the repo: it has to be installed,
// e.g. `npx playwright install chromium`). `--render-all` ignores the supplied
// PNGs and renders everything from the SVGs.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const brand = join(repo, 'assets', 'brand');

/** @param {string} file */
const svgUrl = (file) =>
  `data:image/svg+xml;base64,${readFileSync(join(brand, file)).toString('base64')}`;

/** The icon tile on its own: square, edge to edge. @param {number} size */
const iconPage = (size) =>
  `<body style="margin:0;background:#000">` +
  `<img src="${svgUrl('icon.svg')}" width="${String(size)}" height="${String(size)}" style="display:block">`;

/**
 * The splash screen: the mark with relief, 300 px high (288 grid units: the
 * mark.svg viewBox of 304 units adds 8 units of margin on each side), centred
 * on black.
 */
const splashPage = () => {
  const height = (304 / 288) * 300;
  const width = (288 / 288) * 300;
  return (
    `<body style="margin:0;width:1920px;height:1080px;background:#000;position:relative">` +
    `<img src="${svgUrl('mark.svg')}" width="${String(width)}" height="${String(height)}" ` +
    `style="position:absolute;left:${String((1920 - width) / 2)}px;top:${String((1080 - height) / 2)}px">`
  );
};

/**
 * Samsung's launcher icon is 512×423, not square. The tile is a pure vertical
 * gradient, so it is widened to the full width behind a 423×423 icon: no seam,
 * the mark keeps its proportions and its share of the height (56 %).
 */
const tizenPage = () =>
  `<body style="margin:0;width:512px;height:423px;background:linear-gradient(#2a2a2d,#0b0b0c)">` +
  `<img src="${svgUrl('icon.svg')}" width="423" height="423" style="display:block;margin:0 auto">`;

/** @type {Array<{ out: string, width: number, height: number, supplied?: string, page: () => string }>} */
const outputs = [
  {
    out: 'apps/webos/assets/icon.png',
    width: 80,
    height: 80,
    supplied: 'icon-80.png',
    page: () => iconPage(80),
  },
  {
    out: 'apps/webos/assets/largeIcon.png',
    width: 130,
    height: 130,
    supplied: 'icon-130.png',
    page: () => iconPage(130),
  },
  {
    out: 'apps/webos/assets/splash.png',
    width: 1920,
    height: 1080,
    supplied: 'splash-1920x1080.png',
    page: splashPage,
  },
  { out: 'apps/tizen/assets/icon.png', width: 512, height: 423, page: tizenPage },
];

/** @param {string} file @returns {[number, number] | null} */
function pngSize(file) {
  if (!existsSync(file)) return null;
  const buf = readFileSync(file);
  if (buf.subarray(1, 4).toString('ascii') !== 'PNG') return null;
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

const renderAll = process.argv.includes('--render-all');
const toRender = [];
for (const output of outputs) {
  const target = join(repo, output.out);
  mkdirSync(dirname(target), { recursive: true });
  const supplied = output.supplied ? join(brand, 'png', output.supplied) : null;
  const size = supplied ? pngSize(supplied) : null;
  if (!renderAll && supplied && size?.[0] === output.width && size[1] === output.height) {
    copyFileSync(supplied, target);
    console.log(`${output.out} ${String(output.width)}x${String(output.height)} (copied)`);
  } else {
    toRender.push(output);
  }
}

if (toRender.length > 0) {
  /** @type {{ chromium: { launch(): Promise<any> } }} */
  let playwright;
  try {
    playwright = createRequire(import.meta.url)('playwright');
  } catch {
    console.error(
      `Rendering ${toRender.map((o) => o.out).join(', ')} needs Playwright's Chromium ` +
        '(`npm i -g playwright && npx playwright install chromium`).',
    );
    process.exit(1);
  }
  const browser = await playwright.chromium.launch();
  try {
    for (const output of toRender) {
      const page = await browser.newPage({
        viewport: { width: output.width, height: output.height },
        deviceScaleFactor: 1,
      });
      await page.setContent(`<!doctype html><html>${output.page()}</html>`);
      // Runs in the page (a string: no DOM globals in this Node script).
      await page.evaluate('Promise.all(Array.from(document.images, (img) => img.decode()))');
      /** @type {Buffer} */
      const png = await page.screenshot({ type: 'png' });
      writeFileSync(join(repo, output.out), png);
      await page.close();
      console.log(`${output.out} ${String(output.width)}x${String(output.height)} (rendered)`);
    }
  } finally {
    await browser.close();
  }
}
