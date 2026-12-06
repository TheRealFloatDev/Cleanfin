import { describe, expect, it } from 'vitest';
import { detectPlatform } from './index';

describe('detectPlatform', () => {
  it('detects webOS', () => {
    expect(
      detectPlatform(
        'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/79.0.3945.79 Safari/537.36 WebAppManager',
      ),
    ).toBe('webos');
  });

  it('detects Tizen', () => {
    expect(detectPlatform('Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.0) AppleWebKit/537.36')).toBe(
      'tizen',
    );
  });

  it('falls back to browser', () => {
    expect(detectPlatform('Mozilla/5.0 (X11; Linux x86_64) Chrome/131.0')).toBe('browser');
  });
});
