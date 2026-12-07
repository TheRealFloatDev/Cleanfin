import type * as Core from '@cleanfin/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeProfile } from '../../test-utils';
import {
  byTestId,
  focusedText,
  press,
  settle,
  startApp,
  step,
  stopApp,
  topScreen,
  typeText,
  type Harness,
} from '../screen-test-utils';

// Library calls are mocked (home renders empty rows); everything else is real.
vi.mock('@cleanfin/core', async (importOriginal) => {
  const actual = await importOriginal<typeof Core>();
  const page = <T,>(items: T[]) =>
    Promise.resolve({ items, totalCount: items.length, startIndex: 0 });
  return {
    ...actual,
    logout: vi.fn(() => Promise.resolve()),
    getLibraries: vi.fn(() => Promise.resolve([])),
    getResumeItems: vi.fn(() => page([])),
    getNextUp: vi.fn(() => page([])),
    getFavorites: vi.fn(() => page([])),
    getLatestItems: vi.fn(() => Promise.resolve([])),
    getItems: vi.fn(() => page([])),
  };
});

const ANNA = makeProfile('anna');

afterEach(() => {
  stopApp();
});

async function click(el: Element | null): Promise<void> {
  el?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await settle();
}

async function openSettings(profile = ANNA): Promise<Harness> {
  const harness = await startApp({ profiles: [profile], active: profile.id });
  await click(byTestId(harness.host, `profile-${profile.id}`));
  await settle(5);
  await click(harness.host.querySelector('.cf-topbar [aria-label="Settings"]'));
  await settle(3);
  expect(topScreen(harness.host)).toBe('settings');
  return harness;
}

const profilePill = (host: HTMLElement): HTMLElement | null =>
  host.querySelector('.cf-topbar [aria-label="Profile"] .cf-control__content .pf-avatar');
const rowLabel = (host: HTMLElement, key: string): string =>
  byTestId(host, `settings-row-${key}`)?.querySelector('.st-row__content .st-row__label')
    ?.textContent ?? '';

describe('top bar profile pill', () => {
  it('shows the avatar with initials (no image) instead of a bare icon', async () => {
    const { host } = await openSettings();
    const avatar = profilePill(host);
    expect(avatar).not.toBeNull();
    expect(avatar?.querySelector('.pf-avatar__initials')?.textContent).toBe('A');
  });

  it('shows the chosen colour and the custom name’s initials', async () => {
    const { host } = await openSettings({
      ...ANNA,
      appearance: { displayName: 'Papa Bär', color: 'ocean' },
    });
    const avatar = profilePill(host);
    expect(avatar?.getAttribute('data-color')).toBe('ocean');
    expect(avatar?.querySelector('.pf-avatar__initials')?.textContent).toBe('PB');
  });
});

describe('edit profile from settings', () => {
  it('opens from the profile section, applies on Done and updates everything at once', async () => {
    const { host, services } = await openSettings();
    expect(rowLabel(host, 'profile')).toBe('ANNA');
    await click(byTestId(host, 'settings-row-editProfile'));
    await settle();
    expect(byTestId(host, 'profile-edit')).not.toBeNull();
    expect(host.ownerDocument.querySelector('.cf-sheet__title')?.textContent).toBe('Edit Profile');
    expect(byTestId(host, 'profile-edit')?.closest('.cf-sheet')?.textContent).toContain(
      'Only applies in Cleanfin, not on the server.',
    );

    // Keys from here: the keyboard has the focus.
    expect(focusedText(host)).toBe('a');
    for (let i = 0; i < 4; i++) press('Backspace');
    typeText('Papa');
    await settle();
    await step('ArrowLeft');
    expect(focusedText(host)).toBe('profile-edit-name');
    await step('ArrowDown');
    await step('ArrowRight');
    expect(focusedText(host)).toBe('profile-edit-swatch-rose');
    await step('Enter');
    await step('ArrowDown');
    expect(focusedText(host)).toBe('Done');
    await step('Enter');

    expect(services.profileStore.get().activeProfile?.appearance).toEqual({
      displayName: 'Papa',
      color: 'rose',
    });
    expect(byTestId(host, 'profile-edit')).toBeNull();
    // Still the same screen, focus back on the row.
    expect(topScreen(host)).toBe('settings');
    expect(focusedText(host)).toBe('settings-row-editProfile');
    // Settings and top bar show the change right away.
    expect(rowLabel(host, 'profile')).toBe('Papa');
    expect(host.querySelector('.st-aside__title')?.textContent).toBe('Papa');
    expect(profilePill(host)?.getAttribute('data-color')).toBe('rose');
    expect(profilePill(host)?.querySelector('.pf-avatar__initials')?.textContent).toBe('P');
  });

  it('Back closes without changes', async () => {
    const { host, services } = await openSettings();
    await click(byTestId(host, 'settings-row-editProfile'));
    await settle();
    typeText('xyz');
    await step('Escape');
    expect(byTestId(host, 'profile-edit')).toBeNull();
    expect(services.profileStore.get().activeProfile).not.toHaveProperty('appearance');
    expect(focusedText(host)).toBe('settings-row-editProfile');
    expect(topScreen(host)).toBe('settings');
  });
});

describe('settings list and the wheel', () => {
  it('moves the focus row by row, so the pointer reaches the profile rows', async () => {
    const { host } = await openSettings();
    const list = byTestId(host, 'settings-page-main');
    const before = focusedText(host);
    let moves = 0;
    for (let i = 0; i < 40 && focusedText(host) !== 'settings-row-editProfile'; i++) {
      list
        ?.querySelector('.st-row')
        ?.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true }));
      await new Promise((resolve) => {
        setTimeout(resolve, 130);
      });
      await settle();
      moves += 1;
    }
    expect(focusedText(host)).toBe('settings-row-editProfile');
    expect(moves).toBeGreaterThan(1);
    expect(before).not.toBe('settings-row-editProfile');
  });
});
