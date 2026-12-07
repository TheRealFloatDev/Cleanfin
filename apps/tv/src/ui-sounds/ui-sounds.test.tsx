import type { KeyValueStorage } from '@cleanfin/core';
import type { NavigateEvent } from '@cleanfin/focus';
import type { UiSound, UiSoundEngine, UiSoundVolume } from '@cleanfin/ui';
import { createRoot, createSignal } from 'solid-js';
import { afterEach, describe, expect, it } from 'vitest';
import { createSettingsStore } from '../settings';
import { bindUiSounds, isPlayerScreen, previewUiSoundVolume } from './ui-sounds';

function memoryStorage(): KeyValueStorage {
  const data = new Map<string, string>();
  return {
    get: (key) => data.get(key) ?? null,
    set: (key, value) => {
      data.set(key, value);
    },
    remove: (key) => {
      data.delete(key);
    },
  };
}

function fakeEngine(initiallyEnabled = false) {
  const log: string[] = [];
  let enabled = initiallyEnabled;
  let volume: UiSoundVolume = 'medium';
  const engine: UiSoundEngine & { log: string[] } = {
    log,
    get enabled() {
      return enabled;
    },
    get volume() {
      return volume;
    },
    play: (sound: UiSound) => {
      if (enabled) log.push(`play:${sound}`);
    },
    resume: () => log.push('resume'),
    suspend: () => log.push('suspend'),
    setEnabled: (next: boolean) => {
      enabled = next;
    },
    setVolume: (next: UiSoundVolume) => {
      volume = next;
    },
    dispose: () => undefined,
  };
  return engine;
}

const move: NavigateEvent = { type: 'move', inputMode: 'keys', repeat: false, direction: 'down' };

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
});

function setup() {
  const engine = fakeEngine();
  const settings = createSettingsStore(memoryStorage());
  const [player, setPlayer] = createSignal(false);
  const target = new EventTarget();
  const controller = createRoot((d) => {
    dispose = d;
    return bindUiSounds({ engine, settings, isPlayerActive: player, keyTarget: target });
  });
  return { engine, settings, setPlayer, controller, target };
}

describe('app navigation sounds', () => {
  it('follow the settings live', () => {
    const { engine, settings, controller } = setup();
    expect(engine.enabled).toBe(true);
    expect(engine.volume).toBe('medium');
    controller.handle(move);
    expect(engine.log).toEqual(['play:move']);
    settings.set('uiSoundVolume', 'low');
    expect(engine.volume).toBe('low');
    settings.set('uiSounds', false);
    expect(engine.enabled).toBe(false);
  });

  it('are silent while the player is the active screen and release the audio output', () => {
    const { engine, setPlayer, controller, target } = setup();
    setPlayer(true);
    expect(engine.log).toEqual(['suspend']);
    target.dispatchEvent(new Event('keydown'));
    controller.handle(move);
    controller.handle({ ...move, type: 'back' });
    expect(engine.log).toEqual(['suspend']); // no resume, no sound
    setPlayer(false);
    target.dispatchEvent(new Event('keydown'));
    controller.handle(move);
    expect(engine.log).toEqual(['suspend', 'resume', 'play:move']);
  });

  it('detect the player screen from the router', () => {
    expect(isPlayerScreen({ current: () => ({ screen: 'player' }) })).toBe(true);
    expect(isPlayerScreen({ current: () => ({ screen: 'home' }) })).toBe(false);
    expect(isPlayerScreen({ current: () => undefined })).toBe(false);
  });

  it('preview a volume with a sample at that volume', () => {
    const engine = fakeEngine(true);
    previewUiSoundVolume('high', engine);
    expect(engine.volume).toBe('high');
    expect(engine.log).toEqual(['play:select']);
  });
});
