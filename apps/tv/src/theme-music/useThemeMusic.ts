import { getThemeSongs, themeSongUrl } from '@cleanfin/core';
import { createEffect, onCleanup, untrack, type Accessor } from 'solid-js';
import { fromSubscribable, usePlatform } from '../platform/context';
import { useRouter, useScreen } from '../router';
import { useActiveSession } from '../session';
import { useSettings } from '../settings';
import { themeMusic, type ThemeMusicService } from './service';

/**
 * Plays the theme song of `itemId` while the calling screen is on top, the
 * app is visible and the "Theme music" setting is on. Leaving the page
 * (Back, another page, the player or a trailer opening), hiding the app or
 * switching the setting off fades it out (opening the player cuts it). One
 * line in a detail page:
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

  createEffect(() => {
    const id = itemId();
    if (!id || !settings.settings.themeMusic || !screen.isActive()) return;
    if (visibility() !== 'visible') {
      service.stopAll();
      return;
    }
    const ticket = service.play({
      load: async (signal) => {
        const songs = await getThemeSongs(session, id, { signal });
        const song = songs[0];
        return song ? themeSongUrl(session.api, song.id, session.userId) : undefined;
      },
    });
    onCleanup(() => {
      // Video starts (player, trailer): cut at once instead of fading over it.
      service.stop(ticket, { immediate: untrack(() => router.current())?.screen === 'player' });
    });
  });
}
