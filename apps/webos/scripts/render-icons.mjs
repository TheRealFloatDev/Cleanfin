// Launcher icons and splash screen of the TV packages, from the brand files in
// assets/brand/ (see assets/brand/BRAND.md):
//
//   pnpm --filter @cleanfin/webos icons
//
// Writes
//   apps/webos/assets/icon.png        80×80      flat mark, 62 % high, transparent
//   apps/webos/assets/largeIcon.png   130×130    flat mark, 62 % high, transparent
//   apps/webos/assets/splash.png      1920×1080  mark.svg, 300 px high, centred on #000
//   apps/tizen/assets/icon.png        512×423    icon.svg, tile widened to 512×423
//
// The webOS launcher draws the icon centred on a larger rounded tile that it
// fills with `iconColor` from appinfo.json (and lightens when focused). A tile
// of our own would show as a square inside that tile, so the two webOS icons
// carry no tile: only the mark on a transparent background, always rendered
// from the mark path below (never copied from assets/brand/png/).
//
// For the splash, a PNG of exactly the right size in assets/brand/png/ (the
// designer's export) is copied as it is. Everything else is rendered in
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

/** The mark on the 512 grid (assets/brand/BRAND.md); bounding box 120–392 × 112–400. */
const FIN = 'M120 400 A304 304 0 0 1 352 112 A344 344 0 0 0 392 400 Z';

/** Share of the icon height taken by the mark (the brand icon tile: 56 %). */
const WEBOS_MARK_HEIGHT = 0.62;

/**
 * webOS launcher icon: the flat mark with the silver gradient, no tile, no drop
 * shadow, no relief edges (on a tile colour we do not control they would form a
 * halo or turn to mush at 80 px). The viewBox puts the mark at 62 % of the
 * height, horizontally centred (the area centroid is within 1 unit of the box
 * centre) and lifted by 12 grid units: the fin's weight sits low (centroid 33
 * units below the box centre), so the geometric centre looks too low.
 * @param {number} size
 */
const webosIconPage = (size) => {
  const view = 288 / WEBOS_MARK_HEIGHT;
  const cx = 256;
  const cy = 256 + 12;
  const box = [cx - view / 2, cy - view / 2, view, view].map((n) => n.toFixed(2)).join(' ');
  return (
    `<body style="margin:0;background:transparent">` +
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" width="${String(size)}" height="${String(size)}" style="display:block">` +
    `<defs><linearGradient id="s" x1="0" y1="112" x2="0" y2="400" gradientUnits="userSpaceOnUse">` +
    `<stop offset="0" stop-color="#FFFFFF"/><stop offset="0.55" stop-color="#E4E4E7"/><stop offset="1" stop-color="#B4B4BA"/>` +
    `</linearGradient></defs><path d="${FIN}" fill="url(#s)"/></svg>`
  );
};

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

/** @type {Array<{ out: string, width: number, height: number, supplied?: string, transparent?: boolean, page: () => string }>} */
const outputs = [
  {
    out: 'apps/webos/assets/icon.png',
    width: 80,
    height: 80,
    transparent: true,
    page: () => webosIconPage(80),
  },
  {
    out: 'apps/webos/assets/largeIcon.png',
    width: 130,
    height: 130,
    transparent: true,
    page: () => webosIconPage(130),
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
      const png = await page.screenshot({
        type: 'png',
        omitBackground: output.transparent === true,
      });
      writeFileSync(join(repo, output.out), png);
      await page.close();
      console.log(`${output.out} ${String(output.width)}x${String(output.height)} (rendered)`);
    }
  } finally {
    await browser.close();
  }
}
