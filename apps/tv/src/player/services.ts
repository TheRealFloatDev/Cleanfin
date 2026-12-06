import {
  createPlayerController,
  type PlayerController,
  type PlayerControllerDeps,
  type VideoBackend,
} from '@cleanfin/core';
import type { Platform } from '@cleanfin/platform';
import { hlsJsFactory } from './hls-engine';
import { createHtmlVideoBackend, type PlaybackEngine } from './html-video-backend';

/** A backend plus (optionally) the engine of its current source for the stats overlay. */
export type PlayerBackend = VideoBackend & { engine?(): PlaybackEngine | undefined };

/**
 * Factories the player screen uses. Replaceable as a whole in tests
 * (`playerServices.createController = …`); the app never changes them.
 */
export interface PlayerServices {
  createBackend(video: HTMLVideoElement, platform: Pick<Platform, 'id'>): PlayerBackend;
  createController(deps: PlayerControllerDeps): PlayerController;
}

export const defaultPlayerServices: PlayerServices = {
  createBackend: (video, platform) =>
    createHtmlVideoBackend(video, {
      platformId: platform.id,
      // Never construct hls.js on TVs (native HLS pipeline).
      hlsFactory: platform.id === 'browser' ? hlsJsFactory : null,
      hls: devHlsMode(),
    }),
  createController: createPlayerController,
};

export const playerServices: PlayerServices = { ...defaultPlayerServices };

/** Development only: `?hls=native|hlsjs` forces an HLS engine in the browser. */
function devHlsMode(): 'auto' | 'native' | 'hlsjs' {
  if (!import.meta.env.DEV || typeof location === 'undefined') return 'auto';
  const mode = new URLSearchParams(location.search).get('hls');
  return mode === 'native' || mode === 'hlsjs' ? mode : 'auto';
}
