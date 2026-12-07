import { createSignal } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button } from '../focusable/controls';
import { IconSearch } from '../icons/icons';
import {
  focusedElement,
  mountWithFocus,
  press,
  pressN,
  tick,
  type Harness,
} from '../test/focus-harness';
import { TopBar } from './TopBar';

let h: Harness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

const ITEMS = [
  { key: 'home', label: 'Home' },
  { key: 'movies', label: 'Filme' },
  { key: 'series', label: 'Serien' },
  { key: 'search', label: 'Suche', icon: IconSearch, iconOnly: true },
];

describe('TopBar', () => {
  it('selects an entry only on OK, never on focus', async () => {
    const onSelect = vi.fn();
    h = mountWithFocus(() => <TopBar items={ITEMS} active="home" onSelect={onSelect} />);
    await tick();
    expect(focusedElement()?.textContent).toContain('Home');
    await pressN('ArrowRight', 2);
    expect(focusedElement()?.textContent).toContain('Serien');
    expect(onSelect).not.toHaveBeenCalled();
    press('Enter');
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('series');
    await pressN('ArrowRight', 1);
    expect(focusedElement()?.getAttribute('aria-label')).toBe('Suche');
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('enters on the active entry and is not focusable while hidden', async () => {
    const [visible, setVisible] = createSignal(true);
    h = mountWithFocus(() => (
      <>
        <TopBar items={ITEMS} active="movies" onSelect={() => undefined} visible={visible()} />
        <Button id="below" label="Abspielen" />
      </>
    ));
    await tick();
    h.fm.focus('below');
    await pressN('ArrowUp', 1);
    expect(focusedElement()?.textContent).toContain('Filme');
    await pressN('ArrowRight', 1);
    await pressN('ArrowDown', 1);
    // Back up: the bar does not remember "Serien", it enters on the active entry.
    await pressN('ArrowUp', 1);
    expect(focusedElement()?.textContent).toContain('Filme');

    await pressN('ArrowDown', 1);
    setVisible(false);
    await tick();
    expect(document.querySelector('.cf-topbar')?.classList.contains('is-hidden')).toBe(true);
    await pressN('ArrowUp', 1);
    expect(focusedElement()?.textContent).toContain('Abspielen');
  });
});
