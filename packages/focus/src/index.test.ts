import { describe, expect, it } from 'vitest';
import * as focus from './index';

describe('@cleanfin/focus', () => {
  it('loads', () => {
    expect(focus).toBeTypeOf('object');
  });
});
