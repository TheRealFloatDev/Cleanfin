import { createSignal, untrack } from 'solid-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Rail } from '../collections/Rail';
import { PosterCard } from '../focusable/cards';
import {
  focusedElement,
  mountWithFocus,
  press,
  pressN,
  tick,
  type Harness,
} from '../test/focus-harness';
import { MenuItem, MenuList } from './Menu';
import { Dialog, Sheet } from './Sheet';

let h: Harness | undefined;
afterEach(() => {
  h?.dispose();
  h = undefined;
});

const ITEMS = Array.from({ length: 40 }, (_, k) => ({ id: k, name: `Film ${String(k)}` }));

describe('Sheet', () => {
  it('traps focus, closes on Back and returns focus exactly to the opener', async () => {
    const [open, setOpen] = createSignal(false);
    const onPlay = vi.fn();
    h = mountWithFocus(() => (
      <>
        <Rail
          items={ITEMS}
          onLongSelect={() => setOpen(true)}
          renderItem={(item, index) => <PosterCard index={index()} title={item().name} />}
        />
        <Sheet open={open()} onClose={() => setOpen(false)} title="Film 12">
          <MenuList>
            <MenuItem label="Abspielen" onSelect={onPlay} />
            <MenuItem label="Als gesehen markieren" checked />
            <MenuItem label="Zu Meine Liste" />
          </MenuList>
        </Sheet>
      </>
    ));
    await tick();
    await pressN('ArrowRight', 12);
    const opener = focusedElement();
    expect(opener?.getAttribute('aria-label')).toContain('Film 12');

    h.fm.longSelect();
    await tick();
    expect(untrack(open)).toBe(true);
    expect(focusedElement()?.textContent).toContain('Abspielen');

    // Trapped: Up at the top and Left/Right stay inside the sheet.
    await pressN('ArrowUp', 1);
    await pressN('ArrowLeft', 1);
    expect(focusedElement()?.closest('.cf-sheet')).not.toBeNull();
    await pressN('ArrowDown', 1);
    expect(focusedElement()?.textContent).toContain('Als gesehen markieren');

    press('Escape');
    await tick();
    expect(untrack(open)).toBe(false);
    expect(focusedElement()).toBe(opener);
    expect(h.fm.focused.get()?.index).toBe(12);
  });

  it('Dialog focuses the preferred action and runs it on OK', async () => {
    const [open, setOpen] = createSignal(true);
    const quit = vi.fn();
    h = mountWithFocus(() => (
      <Dialog
        open={open()}
        title="Cleanfin beenden?"
        onClose={() => setOpen(false)}
        actions={[
          { label: 'Beenden', onSelect: quit },
          { label: 'Abbrechen', onSelect: () => setOpen(false), preferred: true },
        ]}
      />
    ));
    await tick();
    expect(focusedElement()?.textContent).toContain('Abbrechen');
    await pressN('ArrowUp', 1);
    press('Enter');
    expect(quit).toHaveBeenCalledTimes(1);
    press('Escape');
    await tick();
    expect(untrack(open)).toBe(false);
  });
});

describe('Sheet placement', () => {
  it('supports a bottom panel without a fixed width', async () => {
    h = mountWithFocus(() => (
      <Sheet open onClose={() => undefined} placement="bottom" title="Audio">
        <MenuList>
          <MenuItem label="English" />
        </MenuList>
      </Sheet>
    ));
    await tick();
    const sheet = document.querySelector<HTMLElement>('.cf-sheet');
    expect(sheet?.className).toContain('cf-sheet--bottom');
    const panel = document.querySelector<HTMLElement>('.cf-sheet__panel');
    expect(panel?.style.width).toBe('');
    expect(focusedElement()?.textContent).toContain('English');
  });

  it('keeps explicit widths', async () => {
    h = mountWithFocus(() => (
      <Sheet open onClose={() => undefined} placement="bottom" width={900}>
        <MenuList>
          <MenuItem label="A" />
        </MenuList>
      </Sheet>
    ));
    await tick();
    expect(document.querySelector<HTMLElement>('.cf-sheet__panel')?.style.width).toBe('900px');
  });
});
