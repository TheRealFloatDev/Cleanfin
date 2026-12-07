import {
  createUiSoundController,
  createUiSoundEngine,
  type UiSoundController,
  type UiSoundEngine,
  type UiSoundTestPath,
} from '@cleanfin/ui';
import { createComputed, createEffect, on, onCleanup, untrack } from 'solid-js';
import type { SettingsStore, UiSoundVolumeSetting } from '../settings';

let shared: UiSoundEngine | null = null;

/**
 * The app-wide sound engine (created on first use). It starts disabled –
 * nothing (no `AudioContext`, no audio element) exists until `bindUiSounds`
 * applies the setting.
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

/**
 * Settings → diagnostics: the 1 s test tone through one audio path, whatever
 * backend is selected and even while the navigation sounds are off.
 */
export function playUiTestTone(path: UiSoundTestPath, engine: UiSoundEngine = uiSounds()): void {
  engine.testTone(path);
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
  /** The app is in the background: the output is released, too. */
  isHidden?: () => boolean;
  /** `webos` / `tizen` / `browser`: decides what the `auto` backend picks. */
  platformId?: string;
  /** Where key presses are watched (capture phase). Default `window`. */
  keyTarget?: EventTarget;
}

/**
 * Wires the navigation sounds into the app (call inside a component):
 * follows the "Navigation sounds" settings (and the sound backend of
 * "Advanced") live, mutes everything while the player is the active screen
 * or the app is hidden (sound elements are paused there), and returns
 * the controller to feed `FocusManagerOptions.onNavigate` into. Outside the
 * player the output stays awake while sounds are on (see the engine).
 */
export function bindUiSounds(options: BindUiSoundsOptions): UiSoundController {
  const { engine, settings, isPlayerActive } = options;
  const isHidden = options.isHidden ?? (() => false);
  const controller = createUiSoundController(engine, { isMuted: isPlayerActive });
  if (options.platformId) engine.setPlatform(options.platformId);
  // Known before the engine is first enabled below (creates nothing: the
  // engine starts only once the sounds are enabled).
  engine.setBackend(untrack(() => settings.settings.advanced.uiSoundBackend));
  createEffect(() => {
    engine.setBackend(settings.settings.advanced.uiSoundBackend);
    engine.setVolume(settings.settings.uiSoundVolume);
    engine.setEnabled(settings.settings.uiSounds);
  });
  const reason = (): 'player' | 'hidden' | null =>
    isPlayerActive() ? 'player' : isHidden() ? 'hidden' : null;
  // A computation, not an effect: it runs in the same synchronous update as
  // the navigation to the player, before any effect, so nothing plays any
  // more (a blip already scheduled for the OK that opened the player is
  // stopped) and the keep-alive is stopped long before the player sets its
  // video source. Video owns the audio output. The sound elements are only
  // paused – they keep their sources – so leaving the player (or the app
  // coming back) plays the next sound at once.
  createComputed(
    on(reason, (r) => {
      engine.setMuted(r !== null, r ?? undefined);
    }),
  );
  const target = options.keyTarget ?? (typeof window === 'undefined' ? null : window);
  if (target) onCleanup(controller.attach(target));
  return controller;
}
