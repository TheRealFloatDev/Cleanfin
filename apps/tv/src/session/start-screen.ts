import type { KeyValueStorage } from '@cleanfin/core';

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

/** Storage key of the one-shot "come back here after the restart" marker. */
export const RESTART_RESUME_KEY = 'cleanfin.restart.resume';
/** A marker older than this is ignored (the restart did not happen right away). */
export const RESTART_RESUME_MAX_AGE_MS = 2 * 60_000;

export interface RestartResume {
  readonly profileId: string;
  /** Where in Settings to come back to. */
  readonly page: 'advanced';
}

/**
 * Before an in-app restart (codec changes): remember the profile and the
 * settings page, so the restarted app comes back there instead of asking
 * "Who's watching?".
 */
export function writeRestartResume(
  storage: KeyValueStorage,
  resume: RestartResume,
  now = Date.now(),
): void {
  try {
    storage.set(RESTART_RESUME_KEY, JSON.stringify({ ...resume, at: now }));
  } catch {
    // Without storage the restart simply starts as usual.
  }
}

/** Reads and removes the marker; `null` if absent, stale or for a profile that is gone. */
export function takeRestartResume(
  storage: KeyValueStorage,
  profileIds: readonly string[],
  now = Date.now(),
): RestartResume | null {
  let raw: string | null = null;
  try {
    raw = storage.get(RESTART_RESUME_KEY);
    if (raw !== null) storage.remove(RESTART_RESUME_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<RestartResume & { at: number }>;
    if (
      typeof value.profileId !== 'string' ||
      !profileIds.includes(value.profileId) ||
      typeof value.at !== 'number' ||
      now - value.at < 0 ||
      now - value.at > RESTART_RESUME_MAX_AGE_MS
    ) {
      return null;
    }
    return { profileId: value.profileId, page: 'advanced' };
  } catch {
    return null;
  }
}
