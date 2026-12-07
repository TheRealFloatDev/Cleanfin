import { getThemeSongs, type ApiClient } from '@cleanfin/core';
import { createEffect, onCleanup, untrack, type Accessor } from 'solid-js';
import { fromSubscribable, usePlatform } from '../platform/context';
import { useRouter, useScreen } from '../router';
import { useActiveSession } from '../session';
import { useSettings } from '../settings';
import { themeMusic, type ThemeMusicService } from './service';

/**
 * The theme song as a static stream: the file as it is, no transcoding
 * session on the server (nothing to stop or clean up afterwards). A format
 * the TV cannot play simply fails – silently, like a missing song.
 */
export function themeSongStreamUrl(api: ApiClient, songId: string): string {
  return api.url(
    `/Audio/${encodeURIComponent(songId)}/stream`,
    { static: true },
    { withToken: true },
  );
}

/**
 * Plays the theme song of `itemId` while the calling screen is on top, the
 * app is visible and the "Theme music" setting is on. Leaving the page
 * (Back, another page, the player or a trailer opening), hiding the app or
 * switching the setting off fades it out (opening the player cuts it). The
 * song plays once per page visit: coming back to the page from the player
 * or another page does not start it again. One line in a detail page:
 * `useThemeMusic(() => params.itemId);`
 */
export function useThemeMusic(
  itemId: Accessor<string | undefined>,
  service: ThemeMusicService = themeMusic(),
): void {
  const settings = useSettings();
  const screen = useScreen();
  const router = useRouter();
  const session = useActiveSession();
  const visibility = fromSubscribable(usePlatform().visibility);

  /** The song of this page visit has started once (it never starts again). */
  let played = false;
  createEffect(() => {
    const id = itemId();
    if (!id || !settings.settings.themeMusic || !screen.isActive() || played) return;
    if (visibility() !== 'visible') {
      service.stopAll();
      return;
    }
    const ticket = service.play({
      load: async (signal) => {
        const songs = await getThemeSongs(session, id, { signal });
        const song = songs[0];
        return song ? themeSongStreamUrl(session.api, song.id) : undefined;
      },
      onStart: () => {
        played = true;
      },
    });
    onCleanup(() => {
      // Video starts (player, trailer): cut at once instead of fading over it.
      service.stop(ticket, { immediate: untrack(() => router.current())?.screen === 'player' });
    });
  });
}
