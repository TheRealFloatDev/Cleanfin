import {
  createUiSoundController,
  createUiSoundEngine,
  type UiSoundController,
  type UiSoundEngine,
} from '@cleanfin/ui';
import { createEffect, on, onCleanup } from 'solid-js';
import type { SettingsStore, UiSoundVolumeSetting } from '../settings';

let shared: UiSoundEngine | null = null;

/**
 * The app-wide sound engine (created on first use). It starts disabled – no
 * `AudioContext` exists until `bindUiSounds` applies the setting.
 */
export function uiSounds(): UiSoundEngine {
  shared ??= createUiSoundEngine();
  return shared;
}

/**
 * Settings → volume choice: applies the volume at once and plays a sample.
 * The sample is an explicit preview, so it also plays when the option was
 * clicked with the pointer (the navigation sounds themselves never do).
 */
export function previewUiSoundVolume(
  volume: UiSoundVolumeSetting,
  engine: UiSoundEngine = uiSounds(),
): void {
  engine.setVolume(volume);
  engine.play('select');
}

/** The player is the active (top) screen: navigation sounds are off there. */
export function isPlayerScreen(router: {
  current(): { readonly screen: string } | undefined;
}): boolean {
  return router.current()?.screen === 'player';
}

export interface BindUiSoundsOptions {
  engine: UiSoundEngine;
  settings: SettingsStore;
  /** The player is the active screen: all navigation sounds are off. */
  isPlayerActive: () => boolean;
  /** Where key presses are watched (capture phase). Default `window`. */
  keyTarget?: EventTarget;
}

/**
 * Wires the navigation sounds into the app (call inside a component):
 * follows the "Navigation sounds" settings live, mutes everything while the
 * player is the active screen (and releases the audio output there), and
 * returns the controller to feed `FocusManagerOptions.onNavigate` into.
 */
export function bindUiSounds(options: BindUiSoundsOptions): UiSoundController {
  const { engine, settings, isPlayerActive } = options;
  const controller = createUiSoundController(engine, { isMuted: isPlayerActive });
  createEffect(() => {
    engine.setVolume(settings.settings.uiSoundVolume);
    engine.setEnabled(settings.settings.uiSounds);
  });
  createEffect(
    on(isPlayerActive, (active) => {
      // Video owns the audio output: nothing plays (a blip already scheduled
      // for the OK that opened the player is stopped) and the context is
      // suspended, also when a resume is still pending.
      engine.setMuted(active);
    }),
  );
  const target = options.keyTarget ?? (typeof window === 'undefined' ? null : window);
  if (target) onCleanup(controller.attach(target));
  return controller;
}
