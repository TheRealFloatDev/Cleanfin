import { createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, describe, expect, it } from 'vitest';
import {
  encodeQr,
  formatBits,
  penalty,
  QrCapacityError,
  qrPath,
  QR_QUIET_ZONE,
  utf8Bytes,
  type QrMatrix,
} from './encode';
import { QrCode } from './QrCode';
import { QR_VECTORS } from './vectors';

const DEMO_URL = 'https://demo.jellyfin.org/stable/web/#/quickconnect?code=123456';

const rows = (m: QrMatrix): string[] =>
  m.modules.map((r) => r.map((b) => (b ? '1' : '0')).join(''));

describe('encodeQr', () => {
  it.each(QR_VECTORS.map((v) => [v.text, v] as const))(
    'matches the reference matrix for %j',
    (_text, vector) => {
      const m = encodeQr(vector.text);
      expect(m.version).toBe(vector.version);
      expect(m.size).toBe(vector.version * 4 + 17);
      expect(m.mask).toBe(vector.mask);
      expect(rows(m)).toEqual(vector.rows);
    },
  );

  it('chooses the mask with the lowest penalty', () => {
    const text = DEMO_URL;
    const chosen = encodeQr(text);
    for (let mask = 0; mask < 8; mask += 1) {
      expect(penalty(encodeQr(text, { mask }).modules)).toBeGreaterThanOrEqual(
        penalty(chosen.modules),
      );
    }
  });

  it('is deterministic', () => {
    const text = 'https://media.example.com/jellyfin/web/#/quickconnect?code=987654';
    expect(rows(encodeQr(text))).toEqual(rows(encodeQr(text)));
  });

  it('picks the smallest version that fits (level M byte capacities)', () => {
    // Byte capacity at level M: v1 14, v2 26, v5 84, v6 106, v10 213.
    expect(encodeQr('x'.repeat(14)).version).toBe(1);
    expect(encodeQr('x'.repeat(15)).version).toBe(2);
    expect(encodeQr('x'.repeat(84)).version).toBe(5);
    expect(encodeQr('x'.repeat(85)).version).toBe(6);
    expect(encodeQr('x'.repeat(213)).version).toBe(10);
    expect(encodeQr('x'.repeat(2331)).version).toBe(40);
    expect(() => encodeQr('x'.repeat(2332))).toThrow(QrCapacityError);
  });

  it('draws finder patterns, timing and the dark module', () => {
    const m = encodeQr('HELLO');
    const finder = ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111'];
    const r = rows(m);
    for (let i = 0; i < 7; i += 1) {
      expect(r[i]?.slice(0, 7)).toBe(finder[i]);
      expect(r[i]?.slice(m.size - 7)).toBe(finder[i]);
      expect(r[m.size - 7 + i]?.slice(0, 7)).toBe(finder[i]);
    }
    for (let i = 8; i < m.size - 8; i += 1) {
      expect(m.modules[6]?.[i]).toBe(i % 2 === 0);
      expect(m.modules[i]?.[6]).toBe(i % 2 === 0);
    }
    expect(m.modules[m.size - 8]?.[8]).toBe(true);
  });

  it('computes format information for level M', () => {
    // ISO/IEC 18004 Table C.1: M, mask 0 → 101010000010010; mask 5 → 100000011001110.
    expect(formatBits(0)).toBe(0b101010000010010);
    expect(formatBits(5)).toBe(0b100000011001110);
  });

  it('encodes UTF-8', () => {
    expect(utf8Bytes('aß€🎬')).toEqual([
      0x61, 0xc3, 0x9f, 0xe2, 0x82, 0xac, 0xf0, 0x9f, 0x8e, 0xac,
    ]);
  });
});

describe('qrPath', () => {
  it('merges runs and offsets by the quiet zone', () => {
    const m = encodeQr('HELLO');
    const d = qrPath(m);
    // The top-left finder row is one 7-module run starting at the quiet zone.
    expect(d.startsWith(`M${QR_QUIET_ZONE} ${QR_QUIET_ZONE}h7v1h-7z`)).toBe(true);
    // Every dark module is covered exactly once.
    let covered = 0;
    for (const match of d.matchAll(/h(\d+)v1/g)) covered += Number(match[1]);
    const dark = m.modules.reduce((n, row) => n + row.filter(Boolean).length, 0);
    expect(covered).toBe(dark);
    // Nothing is drawn inside the quiet zone.
    for (const match of d.matchAll(/M(\d+) (\d+)/g)) {
      expect(Number(match[1])).toBeGreaterThanOrEqual(QR_QUIET_ZONE);
      expect(Number(match[2])).toBeGreaterThanOrEqual(QR_QUIET_ZONE);
      expect(Number(match[2])).toBeLessThan(QR_QUIET_ZONE + m.size);
    }
  });
});

describe('QrCode', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('renders one path with a quiet zone, snapped to whole pixels per module', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const [value, setValue] = createSignal(DEMO_URL);
    const dispose = render(
      () => <QrCode value={value()} size={300} label="QR" testId="qr" />,
      host,
    );
    const tile = host.querySelector<HTMLElement>('[data-testid="qr"]');
    const svg = tile?.querySelector('svg');
    if (!tile || !svg) throw new Error('QR code not rendered');
    // Version 5: 37 modules + 2 × 4 quiet zone = 45 → 6 px per module = 270 px.
    expect(svg.getAttribute('viewBox')).toBe('0 0 45 45');
    expect(tile.style.width).toBe('270px');
    expect(svg.querySelectorAll('path')).toHaveLength(1);
    expect(tile.getAttribute('role')).toBe('img');
    expect(tile.getAttribute('aria-label')).toBe('QR');

    const before = svg.querySelector('path')?.getAttribute('d');
    setValue('https://demo.jellyfin.org/stable/web/#/quickconnect?code=654321');
    expect(tile.dataset.value).toContain('654321');
    expect(svg.querySelector('path')?.getAttribute('d')).not.toBe(before);
    dispose();
  });
});
