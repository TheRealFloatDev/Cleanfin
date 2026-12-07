import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..');
const config = readFileSync(join(root, 'config.xml'), 'utf8');

function attr(element: string, name: string): string | undefined {
  const tag = new RegExp(`<${element}\\b[^>]*>`).exec(config)?.[0] ?? '';
  return new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
}

describe('config.xml', () => {
  it('has a valid package and application id', () => {
    const pkg = attr('tizen:application', 'package');
    // Tizen package ids are exactly 10 alphanumeric characters.
    expect(pkg).toMatch(/^[0-9A-Za-z]{10}$/);
    expect(attr('tizen:application', 'id')).toBe(`${String(pkg)}.Cleanfin`);
  });

  it('has an x.y.z version', () => {
    expect(attr('widget', 'version')).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('starts index.html and requests network + remote-key privileges', () => {
    expect(attr('content', 'src')).toBe('index.html');
    expect(config).toContain('http://tizen.org/privilege/internet');
    expect(config).toContain('http://tizen.org/privilege/tv.inputdevice');
    expect(config).toMatch(/<access origin="\*"/);
  });

  it('references an existing PNG icon', () => {
    const icon = readFileSync(join(root, 'assets', String(attr('icon', 'src'))));
    expect(icon.subarray(1, 4).toString('ascii')).toBe('PNG');
    expect([icon.readUInt32BE(16), icon.readUInt32BE(20)]).toEqual([512, 423]);
  });
});
