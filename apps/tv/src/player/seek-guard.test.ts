// The real `<video>` adapter wired to the real controller: a TV pipeline that
// fires `seeked` before `currentTime` has moved must not move the bar back.
import { createPlayerController, createUserSession } from '@cleanfin/core';
import { describe, expect, it } from 'vitest';
// Core's test helpers (not exported from the package).
import { TEST_CLIENT, TEST_DEVICE } from '../../../../packages/core/src/testing/mock-fetch';
import {
  createFakeApi,
  episodeItem,
  FakeClock,
  flush,
  WEBOS_CAPS,
} from '../../../../packages/core/src/testing/player-fakes';
import { FakeVideo } from './fake-video';
import { createHtmlVideoBackend } from './html-video-backend';

const session = createUserSession(
  {
    id: 'srv:u',
    server: { id: 'srv', name: 'S', address: 'http://jf', version: '10.11.0' },
    user: { id: 'u', name: 'U' },
    accessToken: 'tok',
    lastUsedAt: 0,
  },
  { device: TEST_DEVICE, client: TEST_CLIENT },
);

describe('seek guard with the HTML video backend', () => {
  it('keeps the target through a premature seeked and stale time updates', async () => {
    const fake = createFakeApi({ items: [episodeItem('ep1')] });
    const video = new FakeVideo();
    const clock = new FakeClock();
    const backend = createHtmlVideoBackend(video.asElement(), {
      timers: clock,
      probe: () => Promise.resolve({ kind: 'status', status: 200 }),
    });
    const controller = createPlayerController({
      session,
      backend,
      clock,
      api: fake.api,
      getCapabilities: () => WEBOS_CAPS,
      settings: () => ({
        tracks: { subtitleMode: 'off', audioLanguage: 'en' },
        autoplayNextEpisode: false,
        stillWatchingAfterEpisodes: 0,
      }),
      log: () => undefined,
    });
    await controller.start('ep1', { startSeconds: 0 });
    await flush();
    video.duration = 1400;
    video.readyState = 2;
    video.fire('loadeddata');
    video.fire('playing');
    for (let t = 0; t <= 900; t += 100) {
      video.advance(t);
      video.fire('timeupdate');
    }
    await flush();
    expect(controller.get()).toMatchObject({ status: 'playing', positionSeconds: 900 });
    fake.take();

    controller.seek(0);
    expect(video.calls).toContain('seek:0');
    // The TV pipeline: `seeked` and time updates still at the old time.
    video.advance(900.2);
    video.fire('waiting');
    video.fire('seeked');
    video.advance(900.4);
    video.fire('timeupdate');
    await flush();
    expect(controller.get()).toMatchObject({ positionSeconds: 0, seekTargetSeconds: 0 });
    expect(fake.take().filter((c) => c.startsWith('progress '))).toEqual([
      'progress ep1 ps1 pos=0 paused=false a=1 s=-1',
    ]);
    // The target has loaded.
    video.advance(0.3);
    video.fire('playing');
    video.fire('timeupdate');
    expect(controller.get()).toMatchObject({
      status: 'playing',
      positionSeconds: 0.3,
      seekTargetSeconds: undefined,
    });
    await controller.stop();
  });
});
