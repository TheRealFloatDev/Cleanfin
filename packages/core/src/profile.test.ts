import { describe, expect, it } from 'vitest';
import { isProfileColor, PROFILE_COLORS, profileDisplayName, profileId } from './index';

describe('profileId', () => {
  it('combines server and user id', () => {
    expect(profileId('srv', 'usr')).toBe('srv:usr');
  });
});

describe('profileDisplayName', () => {
  const user = { id: 'u', name: 'demo' };
  it('uses the server name without a custom one', () => {
    expect(profileDisplayName({ user })).toBe('demo');
    expect(profileDisplayName({ user, appearance: { color: 'rose' } })).toBe('demo');
  });
  it('uses the trimmed custom name', () => {
    expect(profileDisplayName({ user, appearance: { displayName: '  Papa ' } })).toBe('Papa');
  });
  it('falls back to the server name for a blank custom name', () => {
    expect(profileDisplayName({ user, appearance: { displayName: '  ' } })).toBe('demo');
  });
});

describe('isProfileColor', () => {
  it('accepts palette ids only', () => {
    expect(PROFILE_COLORS.every(isProfileColor)).toBe(true);
    expect(isProfileColor('neon')).toBe(false);
    expect(isProfileColor(3)).toBe(false);
  });
});
