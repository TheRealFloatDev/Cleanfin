import { render } from 'solid-js/web';
import { describe, expect, it } from 'vitest';
import * as ui from './index';

describe('@cleanfin/ui', () => {
  it('loads', () => {
    expect(ui).toBeTypeOf('object');
  });

  it('renders Solid JSX in the test environment', () => {
    const host = document.createElement('div');
    const dispose = render(() => <span>Cleanfin</span>, host);
    expect(host.textContent).toBe('Cleanfin');
    dispose();
  });
});
