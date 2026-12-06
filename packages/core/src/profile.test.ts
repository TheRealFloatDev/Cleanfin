import { describe, expect, it } from 'vitest';
import { profileId } from './index';

describe('profileId', () => {
  it('combines server and user id', () => {
    expect(profileId('srv', 'usr')).toBe('srv:usr');
  });
});
