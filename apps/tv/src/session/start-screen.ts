/** Root screens the shell switches between based on the profile state. */
export type RootScreen = 'onboarding' | 'profiles' | 'home';

export interface ProfileState {
  readonly profileCount: number;
  readonly activeProfileId: string | null;
}

/**
 * Screen after a cold start: no profiles → onboarding; otherwise always the
 * profile picker ("Who's watching?"), even if a profile was active last time.
 */
export function decideStartScreen(state: ProfileState): RootScreen {
  return state.profileCount === 0 ? 'onboarding' : 'profiles';
}

/** Root screen for a profile state while the app runs. */
export function rootScreenFor(state: ProfileState): RootScreen {
  if (state.profileCount === 0) return 'onboarding';
  return state.activeProfileId === null ? 'profiles' : 'home';
}

/**
 * Whether a change of the profile state must reset the stack, and to which
 * root: a profile was selected or switched → home; the active profile was
 * signed out/removed → profiles; the last profile is gone → onboarding.
 * Adding a profile without activating it, or profile metadata changes, do
 * not navigate (`null`).
 */
export function rootScreenForChange(previous: ProfileState, next: ProfileState): RootScreen | null {
  if (next.profileCount === 0) return previous.profileCount === 0 ? null : 'onboarding';
  if (next.activeProfileId === previous.activeProfileId) return null;
  return rootScreenFor(next);
}
