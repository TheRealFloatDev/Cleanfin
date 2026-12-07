import { FocusGroup, useFocusManager, useInputMode } from '@cleanfin/focus';
import { IconSearch, IconSettings, IconUser, TopBar, type TopBarItem } from '@cleanfin/ui';
import { Show, type JSX } from 'solid-js';
import { useI18n } from '../i18n';
import { Avatar } from '../screens/profiles/Avatar';
import { useRouter } from '../router';
import { useProfiles, useSession } from '../session';
import './shell.css';

export type NavKey = 'home' | 'movies' | 'shows' | 'search' | 'settings' | 'profile';

/** Id of the top bar's focus group (`manager.focus(TOP_NAV_ID)`). */
export const TOP_NAV_ID = 'top-nav';

export interface TopNavProps {
  /** The section the screen belongs to (marked, entered first). */
  active: NavKey;
  /** Shown (default true). Hidden = slid up, faded, not focusable. */
  visible?: boolean;
  /** Visible but not reachable yet (e.g. while the first row loads). Default true. */
  focusable?: boolean;
  /**
   * Pointer only: while the bar is hidden (content scrolled), a thin zone at
   * the top edge calls this when the pointer reaches it – the screen scrolls
   * back to the top, which brings the bar back.
   */
  onReveal?: () => void;
}

/**
 * The tvOS-style top bar of the main sections: Home · Movies · Shows ·
 * Search · Settings · Profile. Lives inside each main screen (it scrolls away
 * with it and is absent on detail pages). OK switches the section by
 * replacing the stack root – sections never stack up; Search is pushed on top
 * (Back returns to the section and focus it was opened from); the profile
 * entry leaves the profile ("Who's watching?").
 */
export function TopNav(props: TopNavProps): JSX.Element {
  const { t } = useI18n();
  const router = useRouter();
  const profiles = useProfiles();
  const session = useSession();
  const inputMode = useInputMode();

  /**
   * The profile's avatar in the pill (its colour and initials, or the server
   * image). Reads the profile itself, so a rename or new colour updates the
   * pill without rebuilding the bar.
   */
  const profileArt = (): JSX.Element => (
    <Show when={session()}>
      {(s) => (
        <Avatar
          address={s().profile.server.address}
          user={s().profile.user}
          appearance={s().profile.appearance}
          size={40}
        />
      )}
    </Show>
  );

  const items = (): TopBarItem[] => {
    const signedIn = session() !== null;
    return [
      { key: 'home', label: t('nav.home') },
      { key: 'movies', label: t('nav.movies') },
      { key: 'shows', label: t('nav.shows') },
      { key: 'search', label: t('nav.search'), icon: IconSearch, iconOnly: true },
      { key: 'settings', label: t('nav.settings'), icon: IconSettings, iconOnly: true },
      signedIn
        ? { key: 'profile', label: t('nav.profile'), art: profileArt, iconOnly: true }
        : { key: 'profile', label: t('nav.profile'), icon: IconUser, iconOnly: true },
    ];
  };

  const select = (key: string): void => {
    if (key === props.active) return;
    switch (key as NavKey) {
      case 'home':
        router.reset('home', { focusNav: true });
        break;
      case 'movies':
        router.reset('library', { kind: 'movies', focusNav: true });
        break;
      case 'shows':
        router.reset('library', { kind: 'shows', focusNav: true });
        break;
      case 'search':
        // Search is a detour, not a section: Back returns to where it was opened.
        router.push('search');
        break;
      case 'settings':
        router.reset('settings');
        break;
      case 'profile':
        // The shell resets to "Who's watching?" when no profile is active.
        profiles.deactivate();
        break;
    }
  };

  return (
    <>
      <FocusGroup orientation="horizontal" disabled={props.focusable === false} class="cf-topnav">
        <TopBar
          id={TOP_NAV_ID}
          items={items()}
          active={props.active}
          visible={props.visible !== false}
          onSelect={select}
        />
      </FocusGroup>
      <Show when={props.onReveal && props.visible === false && inputMode() === 'pointer'}>
        <div
          class="cf-topnav__edge"
          aria-hidden="true"
          data-testid="topnav-edge"
          onMouseMove={() => {
            props.onReveal?.();
          }}
        />
      </Show>
    </>
  );
}

/**
 * Back on the main sections – one model for Home, Movies, Shows, Search and
 * Settings:
 *
 * 1. In the content: the screen's own first step (`content`: scroll the grid
 *    or rows back to the top, leave a settings sub-page, results → keyboard).
 * 2. Then the top bar.
 * 3. On the top bar: Home – the Home screen below (Search opened from Home)
 *    comes back as it was left; otherwise a fresh Home with focus on its top
 *    bar. On Home's own top bar, Back asks to exit the app.
 *
 * Returns the `onBack` handler for the screen's outermost focus group.
 */
export function useSectionBack(content?: () => boolean): () => boolean {
  const manager = useFocusManager();
  const router = useRouter();
  return () => {
    const nav = manager.getById(TOP_NAV_ID);
    if (!nav?.hasFocus) {
      if (content?.()) return true;
      if (nav && manager.focus(nav)) return true;
    }
    const stack = router.stack();
    const current = stack[stack.length - 1];
    const below = stack[stack.length - 2];
    // Home itself (the stack root): "Exit Cleanfin?".
    if (current?.screen === 'home') return router.back();
    if (below?.screen === 'home' && stack.length === 2) return router.pop();
    router.reset('home', { focusNav: true });
    return true;
  };
}
