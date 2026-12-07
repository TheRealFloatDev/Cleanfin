import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..');

function pngSize(file: string): [number, number] {
  const buf = readFileSync(join(root, 'assets', file));
  expect(buf.subarray(1, 4).toString('ascii')).toBe('PNG');
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

describe('appinfo.json', () => {
  const appinfo = JSON.parse(readFileSync(join(root, 'appinfo.json'), 'utf8')) as Record<
    string,
    unknown
  >;

  it('has the required webOS fields', () => {
    expect(appinfo).toMatchObject({
      id: 'dev.cleanfin.app',
      type: 'web',
      main: 'index.html',
      resolution: '1920x1080',
      disableBackHistoryAPI: true,
    });
  });

  it('has an x.y.z version without leading zeros', () => {
    expect(appinfo.version).toMatch(/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/);
  });

  it('declares the ACG groups of the Luna calls in packages/platform/src/webos.ts', () => {
    // systemproperty/getSystemInfo → systemconfig.query; sm/deviceid/getIDs → deviceinfo.query
    // (LG ACG guide; enforced from webOS 26/27, ignored by older TVs).
    expect(appinfo.requiredACG).toEqual(['systemconfig.query', 'deviceinfo.query']);
  });

  it('references icons with the expected sizes', () => {
    expect(appinfo.icon).toBe('icon.png');
    expect(appinfo.largeIcon).toBe('largeIcon.png');
    expect(pngSize('icon.png')).toEqual([80, 80]);
    expect(pngSize('largeIcon.png')).toEqual([130, 130]);
    expect(pngSize('splash.png')).toEqual([1920, 1080]);
  });

  it('ships the brand artwork from assets/brand/png (scripts/render-icons.mjs copies it)', () => {
    const brand = join(root, '..', '..', 'assets', 'brand', 'png');
    const same = (asset: string, supplied: string): boolean =>
      readFileSync(join(root, 'assets', asset)).equals(readFileSync(join(brand, supplied)));
    expect(same('icon.png', 'icon-80.png')).toBe(true);
    expect(same('largeIcon.png', 'icon-130.png')).toBe(true);
    expect(same('splash.png', 'splash-1920x1080.png')).toBe(true);
    // Launch-point colour: the middle of the icon tile's gradient (#2A2A2D → #0B0B0C).
    expect(appinfo.iconColor).toBe('#1b1b1c');
    expect(appinfo.splashBackground).toBe('splash.png');
  });
});
