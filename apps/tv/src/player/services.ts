import {
  createPlayerController,
  createStopReportOutbox,
  type KeyValueStorage,
  type PlayerController,
  type PlayerControllerDeps,
  type StopReportOutbox,
  type StopReportState,
  type VideoBackend,
} from '@cleanfin/core';
import type { Platform } from '@cleanfin/platform';
import { registerProfileData } from '../session/profile-data';
import { hlsJsFactory } from './hls-engine';
import { createHtmlVideoBackend, type PlaybackEngine } from './html-video-backend';

/** A backend plus (optionally) the engine of its current source for the stats overlay. */
export type PlayerBackend = VideoBackend & { engine?(): PlaybackEngine | undefined };

/**
 * Factories and hooks the player screen uses. Replaceable in tests
 * (`playerServices.createController = …`) and at app start (hooks).
 */
export interface PlayerServices {
  createBackend(video: HTMLVideoElement, platform: Pick<Platform, 'id'>): PlayerBackend;
  createController(deps: PlayerControllerDeps): PlayerController;
  /**
   * The stop-report outbox of a profile (persisted, so stops lost to a closed
   * app or a dead connection are sent on the next start). One per profile.
   */
  stopOutbox(
    profileId: string,
    storage: KeyValueStorage,
    send: (state: StopReportState) => Promise<void>,
  ): StopReportOutbox;
  /**
   * The player screen closed (any exit path) after playing `itemId` (and
   * `seriesId` for episodes); called once per played item after the final
   * reports were sent. The app wires it to refresh its library data
   * (`invalidateAfterPlayback`). Default: no-op.
   */
  onPlaybackClosed(itemId: string, seriesId?: string): void;
}

const outboxes = new Map<string, StopReportOutbox>();

/** Playback stop reports not delivered yet (sent on the next start). */
export function pendingStopsKey(profileId: string): string {
  return `cleanfin.player.pendingStops.${profileId}`;
}
// A removed profile's reports can never be sent any more (its token is gone).
registerProfileData((storage, profileId) => {
  outboxes.delete(profileId);
  storage.remove(pendingStopsKey(profileId));
});

export const defaultPlayerServices: PlayerServices = {
  createBackend: (video, platform) =>
    createHtmlVideoBackend(video, {
      platformId: platform.id,
      // Never construct hls.js on TVs (native HLS pipeline; the webOS build has no hls.js).
      hlsFactory: platform.id === 'browser' ? hlsJsFactory : null,
      hls: devHlsMode(),
    }),
  createController: createPlayerController,
  stopOutbox(profileId, storage, send) {
    let outbox = outboxes.get(profileId);
    if (!outbox) {
      outbox = createStopReportOutbox({
        storage,
        key: pendingStopsKey(profileId),
        // The first controller's API sends for all (same profile, same server).
        send,
        log: (message, detail) => {
          console.warn(`[cleanfin/player] ${message}`, detail);
        },
      });
      outboxes.set(profileId, outbox);
    }
    return outbox;
  },
  onPlaybackClosed: () => undefined,
};

export const playerServices: PlayerServices = { ...defaultPlayerServices };

/** Development only: `?hls=native|hlsjs` forces an HLS engine in the browser. */
function devHlsMode(): 'auto' | 'native' | 'hlsjs' {
  if (!import.meta.env.DEV || typeof location === 'undefined') return 'auto';
  const mode = new URLSearchParams(location.search).get('hls');
  return mode === 'native' || mode === 'hlsjs' ? mode : 'auto';
}
