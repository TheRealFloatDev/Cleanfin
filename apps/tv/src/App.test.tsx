import { createProfileStore } from '@cleanfin/core';
import { createLocalStorage } from '@cleanfin/platform';
import { createUiSoundEngine, type AudioContextLike, type UiSoundEngine } from '@cleanfin/ui';
import { render } from 'solid-js/web';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { bootstrap, CLIENT_INFO, type AppServices } from './bootstrap';
import { SETTINGS_STORAGE_KEY } from './settings';
import type * as Registry from './screens/registry';
import { makeProfile } from './test-utils';

/** Lets a test make the start screen throw while rendering (the next N renders). */
const failures = vi.hoisted(() => ({ onboarding: 0 }));

vi.mock('./screens/registry', async (importOriginal) => {
  const original = await importOriginal<typeof Registry>();
  const Onboarding = original.screens.onboarding;
  return {
    screens: {
      ...original.screens,
      onboarding: (props: Parameters<typeof Onboarding>[0]) => {
        if (failures.onboarding > 0) {
          failures.onboarding -= 1;
          throw new Error('screen failed');
        }
        return Onboarding(props);
      },
    },
  };
});

let dispose: (() => void) | undefined;

beforeEach(() => {
  localStorage.clear();
  failures.onboarding = 0;
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = '';
  (services?.platform as { dispose?: () => void } | undefined)?.dispose?.();
  services = undefined;
});

let services: AppServices | undefined;

const tick = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

async function start(
  uiSounds?: UiSoundEngine,
): Promise<{ services: AppServices; host: HTMLElement }> {
  services = await bootstrap({ window });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const s = services;
  dispose = render(
    () => (
      <App
        services={s}
        uiSounds={uiSounds}
        routerOptions={{
          schedule: (cb) => {
            cb();
          },
          selectGuardMs: 0,
        }}
      />
    ),
    host,
  );
  await tick();
  return { services: s, host };
}

function press(key: string): void {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  document.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true }));
}

const topScreen = (host: HTMLElement): string | null => {
  const screens = host.querySelectorAll('.cf-screen:not(.cf-screen--inactive)');
  return screens[screens.length - 1]?.getAttribute('data-screen') ?? null;
};

describe('App', () => {
  it('starts with onboarding without profiles, focus on the on-screen keyboard', async () => {
    const { host } = await start();
    expect(topScreen(host)).toBe('onboarding');
    const focused = host.querySelector('[data-focused]');
    expect(focused?.closest('.cf-keyboard')).not.toBeNull();
  });

  it('asks before exiting on the root screen; Back closes the prompt', async () => {
    const { host, services: s } = await start();
    const exit = vi.spyOn(s.platform, 'exit').mockImplementation(() => undefined);
    press('Escape');
    await tick();
    expect(host.querySelector('[data-testid="exit-prompt"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="exit-stay"]')?.hasAttribute('data-focused')).toBe(
      true,
    );
    press('Escape');
    await tick();
    expect(host.querySelector('[data-testid="exit-prompt"]')).toBeNull();
    expect(topScreen(host)).toBe('onboarding');

    press('Escape');
    await tick();
    press('ArrowRight');
    await tick();
    press('Enter');
    await tick();
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('shows the profile picker on a cold start and home after picking', async () => {
    const store = createProfileStore(createLocalStorage(window));
    store.saveProfile(makeProfile('anna'));
    store.setActiveProfile('srv1:anna');
    const { host, services: s } = await start();
    expect(s.profileStore.get().activeProfileId).toBeNull();
    expect(topScreen(host)).toBe('profiles');

    s.profileStore.setActiveProfile('srv1:anna');
    await tick();
    expect(topScreen(host)).toBe('home');
    expect(host.querySelectorAll('.cf-screen')).toHaveLength(1);

    s.profileStore.removeProfile('srv1:anna');
    await tick();
    expect(topScreen(host)).toBe('onboarding');
  });

  it('follows the language setting', async () => {
    localStorage.setItem(
      `cleanfin:${SETTINGS_STORAGE_KEY}`,
      JSON.stringify({ version: 1, settings: { language: 'de' } }),
    );
    const { host, services: s } = await start();
    expect(document.documentElement.lang).toBe('de');
    expect(host.textContent).toContain('Willkommen bei Cleanfin');
    s.settings.set('language', 'en');
    expect(host.textContent).toContain('Welcome to Cleanfin');
  });

  it('identifies itself as Cleanfin with the package version', async () => {
    const { services: s } = await start();
    expect(CLIENT_INFO.name).toBe('Cleanfin');
    expect(s.client.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(s.device.deviceId).toMatch(/^cf-/);
  });

  it('shows the error state when a screen fails to render, and Try Again renders it again', async () => {
    failures.onboarding = 1;
    const { host } = await start();
    const error = host.querySelector('[data-testid="error-screen"]');
    expect(error).not.toBeNull();
    // The retry button is focused: OK triggers it.
    expect(host.querySelector('[data-testid="error-retry"]')?.hasAttribute('data-focused')).toBe(
      true,
    );
    press('Enter');
    await tick();
    expect(host.querySelector('[data-testid="error-screen"]')).toBeNull();
    expect(topScreen(host)).toBe('onboarding');
    expect(host.querySelector('[data-focused]')?.closest('.cf-keyboard')).not.toBeNull();
  });

  it('passes its translations to the ui components', async () => {
    localStorage.setItem(
      `cleanfin:${SETTINGS_STORAGE_KEY}`,
      JSON.stringify({ version: 1, settings: { language: 'de' } }),
    );
    const { host } = await start();
    const labels = Array.from(host.querySelectorAll('.cf-keyboard [aria-label]')).map((el) =>
      el.getAttribute('aria-label'),
    );
    expect(labels).toContain('Löschen');
    expect(labels).not.toContain('Delete');
  });

  it('ticks on D-pad moves (on-screen keyboard too), follows the setting and ignores the mouse', async () => {
    const started: string[] = [];
    const param = () => ({
      value: 0,
      setValueAtTime: () => undefined,
      linearRampToValueAtTime: () => undefined,
      exponentialRampToValueAtTime: () => undefined,
    });
    const node = () => ({ connect: () => undefined, disconnect: () => undefined });
    const ctx = {
      currentTime: 0,
      sampleRate: 8000,
      state: 'running',
      destination: node(),
      resume: () => undefined,
      suspend: () => undefined,
      createGain: () => ({ ...node(), gain: param() }),
      createBiquadFilter: () => ({ ...node(), type: 'lowpass', frequency: param(), Q: param() }),
      createOscillator: () => {
        const osc = {
          ...node(),
          type: 'sine',
          frequency: param(),
          onended: null,
          start: () => started.push(osc.type),
          stop: () => undefined,
        };
        return osc;
      },
      createBufferSource: () => ({
        ...node(),
        buffer: null,
        onended: null,
        start: () => undefined,
        stop: () => undefined,
      }),
      createBuffer: (_c: number, length: number) => {
        const data = new Float32Array(length);
        return { getChannelData: () => data };
      },
    };
    let now = 0;
    const engine = createUiSoundEngine({
      createContext: () => ctx as unknown as AudioContextLike,
      now: () => (now += 1000),
    });
    const { host, services: s } = await start(engine);
    expect(engine.enabled).toBe(true);
    press('ArrowRight');
    await tick();
    expect(started).toEqual(['sine']); // move: one partial

    const key = host.querySelectorAll('.cf-keyboard [data-key]')[5];
    key?.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 5, clientY: 5 }));
    await tick();
    expect(key?.hasAttribute('data-focused')).toBe(true);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    key?.dispatchEvent(click);
    await tick();
    expect(click.defaultPrevented).toBe(true); // the key was selected …
    expect(started).toHaveLength(1); // … silently

    s.settings.set('uiSounds', false);
    press('ArrowLeft');
    await tick();
    expect(started).toHaveLength(1);
  });
});
