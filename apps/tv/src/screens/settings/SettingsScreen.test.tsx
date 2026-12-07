import { logout } from '@cleanfin/core';
import type * as Core from '@cleanfin/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pendingStopsKey } from '../../player/services';
import { RESTART_RESUME_KEY } from '../../session/start-screen';
import { makeProfile } from '../../test-utils';
import { libraryStorageKey } from '../library/persistence';
import { expiredProfilesFor } from '../profiles/session-expiry';
import { recentKey } from '../search/recent';
import { uiSounds } from '../../ui-sounds/ui-sounds';
import {
  byTestId,
  focusedText,
  settle,
  startApp,
  step,
  stopApp,
  topScreen,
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

beforeEach(() => {
  vi.mocked(logout).mockClear();
});
afterEach(() => {
  stopApp();
});

const row = (host: HTMLElement, key: string): HTMLElement => {
  const el = byTestId(host, `settings-row-${key}`);
  if (!el) throw new Error(`no row ${key}`);
  return el;
};
/** The value column of a row (the row renders its content twice: read one). */
const value = (host: HTMLElement, key: string): string =>
  row(host, key).querySelector('.st-row__content .st-row__value')?.textContent ?? '';
const label = (host: HTMLElement, key: string): string =>
  row(host, key).querySelector('.st-row__content .st-row__label')?.textContent ?? '';
const page = (host: HTMLElement, key: string): HTMLElement | null =>
  byTestId(host, `settings-page-${key}`);
const dialogButton = (text: string): Element | undefined =>
  [...document.querySelectorAll('.cf-dialog__button')].find(
    (b) => (b.querySelector('.cf-control__label') ?? b).textContent === text,
  );
const aside = (host: HTMLElement): string =>
  host.querySelector('.st-aside__title')?.textContent ?? '';

/** Pointer click (Magic Remote / mouse): focuses and selects the row. */
async function click(el: Element): Promise<void> {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await settle();
}

async function openSettings(): Promise<Harness> {
  const harness = await startApp({ profiles: [ANNA], active: ANNA.id });
  const tile = byTestId(harness.host, `profile-${ANNA.id}`);
  if (tile) await click(tile);
  await settle(5);
  const gear = harness.host.querySelector('.cf-topbar [aria-label="Settings"]');
  if (!gear) throw new Error(`no settings entry on ${String(topScreen(harness.host))}`);
  await click(gear);
  await settle(3);
  expect(topScreen(harness.host)).toBe('settings');
  return harness;
}

const stored = (): Record<string, unknown> => {
  const raw = localStorage.getItem('cleanfin:cleanfin.settings');
  return raw ? (JSON.parse(raw) as { settings: Record<string, unknown> }).settings : {};
};

describe('settings screen', () => {
  it('lists the settings with their current values and explains the focused row', async () => {
    const { host } = await openSettings();
    expect(label(host, 'language')).toBe('Language');
    expect(value(host, 'language')).toBe('System');
    expect(value(host, 'themeMusic')).toBe('Off');
    expect(value(host, 'autoplay')).toBe('On');
    expect(value(host, 'stillWatching')).toBe('After 3 Episodes');
    expect(value(host, 'maxBitrate')).toBe('Automatic');
    await step('ArrowDown');
    expect(focusedText(host)).toBe('settings-row-language');
    expect(aside(host)).toBe('Language');
    // The profile row only says who is signed in where: never focused, OK there does nothing.
    expect(label(host, 'profile')).toBe('ANNA');
    expect(value(host, 'profile')).toBe('Home Server');
    row(host, 'profile').dispatchEvent(
      new MouseEvent('mousemove', { bubbles: true, clientX: 1200, clientY: 600 }),
    );
    await settle();
    expect(focusedText(host)).toBe('settings-row-language');
    // Down from the last row above the profile section lands on its first action.
    row(host, 'subtitleStyle').dispatchEvent(
      new MouseEvent('mousemove', { bubbles: true, clientX: 1200, clientY: 650 }),
    );
    await settle();
    await step('ArrowDown');
    expect(focusedText(host)).toBe('settings-row-editProfile');
    // Hovering (Magic Remote) focuses, too; the first action shows the profile card.
    row(host, 'switchProfile').dispatchEvent(
      new MouseEvent('mousemove', { bubbles: true, clientX: 1200, clientY: 700 }),
    );
    await settle();
    expect(focusedText(host)).toBe('settings-row-switchProfile');
    expect(aside(host)).toBe('ANNA');
    expect(host.querySelector('.st-aside')?.textContent).toContain('Home Server');
    // Plain http: marked as not encrypted.
    expect(host.querySelector('.st-aside__warning')).not.toBeNull();
  });

  it('switches the language live and stores it', async () => {
    const { host } = await openSettings();
    await click(row(host, 'language'));
    expect(page(host, 'language')).not.toBeNull();
    // The sub-list opens on the current choice.
    expect(focusedText(host)).toBe('settings-row-language-auto');
    await click(row(host, 'language-de'));
    // Picking returns to the row; the whole UI is German at once.
    expect(focusedText(host)).toBe('settings-row-language');
    expect(label(host, 'language')).toBe('Sprache');
    expect(value(host, 'language')).toBe('Deutsch');
    expect(stored().language).toBe('de');
  });

  it('Back closes a choice without changing it', async () => {
    const { host } = await openSettings();
    await click(row(host, 'subtitleMode'));
    expect(focusedText(host)).toBe('settings-row-subtitleMode-forcedOnly');
    await step('ArrowDown');
    await step('Escape');
    await settle(3);
    expect(focusedText(host)).toBe('settings-row-subtitleMode');
    expect(value(host, 'subtitleMode')).toBe('Forced Only');
    expect(stored().subtitleMode).toBeUndefined();
  });

  it('toggles switches in place', async () => {
    const { host } = await openSettings();
    await click(row(host, 'themeMusic'));
    expect(value(host, 'themeMusic')).toBe('On');
    expect(stored().themeMusic).toBe(true);
    await click(row(host, 'autoplay'));
    expect(value(host, 'autoplay')).toBe('Off');
    expect(stored().autoplayNextEpisode).toBe(false);
  });

  it('stores playback choices (still watching, bitrate, audio language)', async () => {
    const { host } = await openSettings();
    await click(row(host, 'stillWatching'));
    await click(row(host, 'stillWatching-0'));
    expect(value(host, 'stillWatching')).toBe('Never');
    await click(row(host, 'maxBitrate'));
    await click(row(host, 'maxBitrate-20000000'));
    expect(value(host, 'maxBitrate')).toBe('20 Mbit/s');
    await click(row(host, 'audioLanguage'));
    await click(row(host, 'audioLanguage-deu'));
    expect(value(host, 'audioLanguage')).toBe('German');
    expect(stored()).toMatchObject({
      stillWatching: 0,
      maxBitrate: 20_000_000,
      audioLanguage: 'deu',
    });
  });

  it('previews the subtitle style of the focused option before it is picked', async () => {
    const { host } = await openSettings();
    await click(row(host, 'subtitleStyle'));
    await click(row(host, 'subtitle-color'));
    const subs = (): string => host.querySelector('.st-preview .subs')?.className ?? '';
    expect(subs()).toContain('subs--white');
    await step('ArrowDown');
    expect(focusedText(host)).toBe('settings-row-subtitle-color-yellow');
    expect(subs()).toContain('subs--yellow');
    expect(stored().subtitleStyle).toBeUndefined();
    await step('Enter');
    await settle(3);
    expect(focusedText(host)).toBe('settings-row-subtitle-color');
    expect(value(host, 'subtitle-color')).toBe('Yellow');
    expect(stored().subtitleStyle).toMatchObject({ color: 'yellow' });
  });

  it('offers a restart only while a codec override differs from the running one', async () => {
    const { host } = await openSettings();
    await click(row(host, 'advanced'));
    expect(byTestId(host, 'settings-row-restart')).toBeNull();
    await click(row(host, 'codecs'));
    await click(row(host, 'codec-dts'));
    await click(row(host, 'codec-dts-on'));
    expect(value(host, 'codec-dts')).toBe('Always On');
    expect(byTestId(host, 'settings-row-restart')).not.toBeNull();
    expect(stored().advanced).toMatchObject({ codecs: { dts: 'on' } });
    // Back to automatic: nothing to restart for.
    await click(row(host, 'codec-dts'));
    await click(row(host, 'codec-dts-auto'));
    expect(byTestId(host, 'settings-row-restart')).toBeNull();
  });

  it('says "Restart required" on the main list while codec changes wait; restarting comes back here', async () => {
    const { host, services } = await openSettings();
    expect(value(host, 'advanced')).toBe('');
    await click(row(host, 'advanced'));
    await click(row(host, 'codecs'));
    await click(row(host, 'codec-dts'));
    await click(row(host, 'codec-dts-on'));
    await step('Escape');
    await step('Escape');
    expect(value(host, 'advanced')).toBe('Restart required');
    // "Restart Now" leaves a one-shot marker for the restarted app …
    const reload = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { href: original.href, reload },
    });
    try {
      await click(row(host, 'advanced'));
      await click(row(host, 'restart'));
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original });
    }
    expect(reload).toHaveBeenCalledTimes(1);
    const marker = services.platform.storage.get(RESTART_RESUME_KEY);
    stopApp();
    // … which opens Settings › Advanced for the same profile (not "Who's watching?").
    const again = await startApp({
      profiles: [ANNA],
      storage: { [RESTART_RESUME_KEY]: marker ?? '' },
    });
    await settle(5);
    expect(topScreen(again.host)).toBe('settings');
    expect(again.services.profileStore.get().activeProfileId).toBe(ANNA.id);
    expect(page(again.host, 'advanced')).not.toBeNull();
    expect(again.services.platform.storage.get(RESTART_RESUME_KEY)).toBeNull();
  });

  it('tells when a change cannot be saved', async () => {
    const { host, services } = await openSettings();
    const storage = services.platform.storage;
    const set = vi.spyOn(storage, 'set').mockImplementation(() => {
      throw new Error('quota');
    });
    try {
      await click(row(host, 'themeMusic'));
      await settle();
      expect(document.querySelector('.cf-toast')?.textContent).toContain('couldn’t be saved');
    } finally {
      set.mockRestore();
    }
  });

  it('stores the advanced switches', async () => {
    const { host } = await openSettings();
    await click(row(host, 'advanced'));
    await click(row(host, 'dolbyVisionMkv'));
    await click(row(host, 'dolbyVisionMkv-hdr10Fallback'));
    await click(row(host, 'burnIn'));
    await click(row(host, 'statsOverlay'));
    expect(stored().advanced).toMatchObject({
      dolbyVisionMkv: 'hdr10Fallback',
      autoSelectBurnIn: true,
      statsOverlay: true,
    });
  });

  it('offers rebuffering in the advanced section (off by default)', async () => {
    const { host } = await openSettings();
    await click(row(host, 'advanced'));
    expect(row(host, 'rebuffer').textContent).toContain('Rebuffering');
    expect(value(host, 'rebuffer')).toBe('Off');
    await click(row(host, 'rebuffer'));
    expect(row(host, 'rebuffer-0').textContent).toContain('Off');
    await click(row(host, 'rebuffer-20'));
    expect(stored().advanced).toMatchObject({ rebufferSeconds: 20 });
    expect(value(host, 'rebuffer')).toBe('20 s');
  });

  it('resets all settings after a confirmation', async () => {
    const { host } = await openSettings();
    await click(row(host, 'themeMusic'));
    await click(row(host, 'advanced'));
    await click(row(host, 'reset'));
    const confirm = dialogButton('Reset');
    expect(confirm).toBeDefined();
    if (confirm) await click(confirm);
    expect(stored().themeMusic).toBe(false);
    expect(document.querySelector('.cf-dialog')).toBeNull();
  });

  it('signs out after a confirmation: revokes the token, removes the profile and all its data', async () => {
    const { host, services } = await openSettings();
    // Per-profile data of every kind (and of another profile, which stays).
    const storage = services.platform.storage;
    storage.set(recentKey(ANNA.id), JSON.stringify(['night']));
    storage.set(libraryStorageKey(ANNA.id), '{"version":1,"kinds":{}}');
    storage.set(pendingStopsKey(ANNA.id), '[]');
    expiredProfilesFor(storage).mark(ANNA.id);
    expiredProfilesFor(storage).mark('srv1:other');
    storage.set(recentKey('srv1:other'), JSON.stringify(['day']));
    await click(row(host, 'signOut'));
    const cancel = dialogButton('Cancel');
    if (cancel) await click(cancel);
    expect(services.profileStore.get().profiles).toHaveLength(1);
    await click(row(host, 'signOut'));
    const confirm = dialogButton('Sign Out');
    expect(confirm).toBeDefined();
    if (confirm) await click(confirm);
    await settle(3);
    expect(logout).toHaveBeenCalledTimes(1);
    expect(services.profileStore.get().profiles).toHaveLength(0);
    expect(topScreen(host)).not.toBe('settings');
    const left = Object.keys(localStorage).filter(
      (key) => key.includes(ANNA.id) || (localStorage.getItem(key) ?? '').includes(ANNA.id),
    );
    expect(left).toEqual([]);
    expect(storage.get(recentKey('srv1:other'))).toBe(JSON.stringify(['day']));
    expect(expiredProfilesFor(storage).has('srv1:other')).toBe(true);
  });
});

describe('navigation sounds', () => {
  it('toggles the sounds; the volume is only available while they are on and plays a sample', async () => {
    const { host } = await openSettings();
    const engine = uiSounds();
    const play = vi.spyOn(engine, 'play');
    expect(label(host, 'uiSounds')).toBe('Navigation Sounds');
    expect(value(host, 'uiSounds')).toBe('On');
    expect(value(host, 'uiSoundVolume')).toBe('Medium');
    expect(row(host, 'uiSoundVolume').getAttribute('aria-disabled')).toBeNull();

    await click(row(host, 'uiSoundVolume'));
    expect(page(host, 'uiSoundVolume')).not.toBeNull();
    await click(row(host, 'uiSoundVolume-high'));
    expect(stored().uiSoundVolume).toBe('high');
    expect(value(host, 'uiSoundVolume')).toBe('High');
    expect(engine.volume).toBe('high');
    expect(play).toHaveBeenCalledWith('select');

    await click(row(host, 'uiSounds'));
    expect(value(host, 'uiSounds')).toBe('Off');
    expect(stored().uiSounds).toBe(false);
    expect(engine.enabled).toBe(false);
    const volume = row(host, 'uiSoundVolume');
    expect(volume.getAttribute('aria-disabled')).toBe('true');
    expect(volume.classList.contains('st-row--disabled')).toBe(true);
    // Disabled: neither D-pad focus nor a click opens it.
    await click(volume);
    expect(page(host, 'uiSoundVolume')).toBeNull();
    await click(row(host, 'themeMusic'));
    await step('ArrowDown');
    expect(focusedText(host)).toBe('settings-row-uiSounds');
    await step('ArrowDown');
    expect(focusedText(host)).toBe('settings-row-reduceMotion');
    play.mockRestore();
  });
});

describe('navigation sound diagnostics (Advanced)', () => {
  it('chooses the sound backend, shows the output state and plays both test tones', async () => {
    const { host } = await openSettings();
    const engine = uiSounds();
    const testTone = vi.spyOn(engine, 'testTone');
    await click(row(host, 'advanced'));
    expect(label(host, 'uiSoundBackend')).toBe('Play Sounds Via');
    expect(value(host, 'uiSoundBackend')).toBe('Automatic');
    // jsdom has no WebAudio: `auto` plays through audio elements.
    expect(label(host, 'uiSoundOutput')).toBe('Sound Output');
    expect(value(host, 'uiSoundOutput')).toMatch(/^Audio Element/);

    await click(row(host, 'uiSoundBackend'));
    await click(row(host, 'uiSoundBackend-webaudio'));
    expect(stored().advanced).toMatchObject({ uiSoundBackend: 'webaudio' });
    expect(engine.backend).toBe('webaudio');
    await new Promise((resolve) => setTimeout(resolve, 600)); // the row refreshes
    expect(value(host, 'uiSoundOutput')).toMatch(/^WebAudio/);

    await click(row(host, 'uiSoundTestWebAudio'));
    await click(row(host, 'uiSoundTestElement'));
    expect(testTone.mock.calls).toEqual([['webaudio'], ['element']]);
    testTone.mockRestore();
    await click(row(host, 'uiSoundBackend'));
    await click(row(host, 'uiSoundBackend-auto'));
    expect(engine.backend).toBe('auto');
  });
});

describe('sound lab (Advanced → Navigation Sounds)', () => {
  it('opens the ten variants, turns the engine off while open and back on afterwards', async () => {
    const { host } = await openSettings();
    const engine = uiSounds();
    await click(row(host, 'advanced'));
    expect(label(host, 'soundLab')).toBe('Sound Lab');
    await click(row(host, 'soundLab'));
    expect(page(host, 'soundLab')).not.toBeNull();
    expect(engine.inLab).toBe(true);
    const labels = Array.from({ length: 10 }, (_, i) => label(host, `soundLab-${String(i + 1)}`));
    expect(labels[0]).toBe('1 · Plain (Blob)');
    expect(labels[4]).toBe('5 · After a release cycle');
    expect(labels[9]).toBe('10 · With 10 more loaded elements');
    const note = (n: number): string =>
      row(host, `soundLab-${String(n)}`).querySelector('.st-row__content .st-row__note')
        ?.textContent ?? '';
    expect(note(1)).toBe('not played yet');
    await click(row(host, 'soundLab-1'));
    expect(note(1)).toBe('waiting');
    // Navigation sounds stay off in the lab.
    await step('ArrowDown');
    expect(engine.diagnostics().silence).toBe('lab');
    await step('Escape');
    await settle(3);
    expect(page(host, 'soundLab')).toBeNull();
    expect(engine.inLab).toBe(false);
    expect(engine.diagnostics().silence).toBeNull();
  });
});
