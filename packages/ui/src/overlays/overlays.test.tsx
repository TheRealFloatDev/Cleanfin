import { createSignal, For, untrack } from 'solid-js';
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
import { MENU_ROW_PITCH, MenuItem, MenuList, menuScrollFirst } from './Menu';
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

describe('MenuList maxRows', () => {
  it('computes the first visible row with minimal movement', () => {
    // 20 rows, 6 visible.
    expect(menuScrollFirst(0, 0, 20, 6)).toBe(0);
    expect(menuScrollFirst(0, 4, 20, 6)).toBe(0);
    expect(menuScrollFirst(0, 5, 20, 6)).toBe(1);
    expect(menuScrollFirst(1, 12, 20, 6)).toBe(8);
    // Back up: moves only once the row above would leave the view.
    expect(menuScrollFirst(8, 10, 20, 6)).toBe(8);
    expect(menuScrollFirst(8, 8, 20, 6)).toBe(7);
    // Never beyond the end.
    expect(menuScrollFirst(8, 19, 20, 6)).toBe(14);
    expect(menuScrollFirst(0, 3, 4, 6)).toBe(0);
  });

  it('scrolls a long list to keep the focused row in view and enters on the preferred row', async () => {
    h = mountWithFocus(() => (
      <MenuList maxRows={5} preferred={9}>
        <For each={ITEMS.slice(0, 12)}>{(item) => <MenuItem label={item.name} />}</For>
      </MenuList>
    ));
    await tick();
    const scroll = document.querySelector<HTMLElement>('.cf-menu-scroll');
    const track = document.querySelector<HTMLElement>('.cf-menu-scroll__track');
    expect(scroll?.style.height).toBe(`${String(5 * MENU_ROW_PITCH - 4)}px`);
    expect(focusedElement()?.textContent).toContain('Film 9');
    // Row 9 with one row below: rows 6–10 visible.
    expect(track?.style.transform).toBe(`translate3d(0px, ${String(-6 * MENU_ROW_PITCH)}px, 0px)`);
    expect(scroll?.classList.contains('has-above')).toBe(true);
    expect(scroll?.classList.contains('has-below')).toBe(true);
    await pressN('ArrowDown', 2);
    expect(focusedElement()?.textContent).toContain('Film 11');
    expect(track?.style.transform).toBe(`translate3d(0px, ${String(-7 * MENU_ROW_PITCH)}px, 0px)`);
    expect(scroll?.classList.contains('has-below')).toBe(false);
  });

  it('follows rows that arrive after the menu opened (height and edge fades)', async () => {
    const [items, setItems] = createSignal(ITEMS.slice(0, 2));
    h = mountWithFocus(() => (
      <MenuList maxRows={5}>
        <For each={items()}>{(item) => <MenuItem label={item.name} />}</For>
      </MenuList>
    ));
    await tick();
    const scroll = document.querySelector<HTMLElement>('.cf-menu-scroll');
    expect(scroll?.style.height).toBe(`${String(2 * MENU_ROW_PITCH - 4)}px`);
    expect(scroll?.classList.contains('has-below')).toBe(false);
    setItems(ITEMS.slice(0, 12));
    await tick();
    expect(scroll?.style.height).toBe(`${String(5 * MENU_ROW_PITCH - 4)}px`);
    expect(scroll?.classList.contains('has-below')).toBe(true);
    await pressN('ArrowDown', 6);
    expect(focusedElement()?.textContent).toContain('Film 6');
    // The list shrinks under the focus: the window stays inside it.
    setItems(ITEMS.slice(0, 3));
    await tick();
    expect(scroll?.style.height).toBe(`${String(3 * MENU_ROW_PITCH - 4)}px`);
    const track = document.querySelector<HTMLElement>('.cf-menu-scroll__track');
    expect(track?.style.transform).toBe('translate3d(0px, 0px, 0px)');
    expect(scroll?.classList.contains('has-below')).toBe(false);
  });
});
