import type { Profile, ProfileStore } from '@cleanfin/core';

/** localStorage key read by {@link applyDevProfile} (written by `scripts/dev-profile.mjs` / Playwright). */
export const DEV_PROFILE_KEY = 'cleanfin.dev.profile';

function isProfile(value: unknown): value is Profile {
  if (typeof value !== 'object' || value === null) return false;
  const p = value as Partial<Profile>;
  return (
    typeof p.id === 'string' &&
    typeof p.accessToken === 'string' &&
    typeof p.server?.address === 'string' &&
    typeof p.user?.id === 'string'
  );
}

/**
 * DEVELOPMENT ONLY (called behind `import.meta.env.DEV`, dropped from
 * production bundles): if a profile was injected under `cleanfin.dev.profile`
 * (e.g. by a Playwright check before the app starts), save and activate it,
 * so screens behind the sign-in can be tried without the onboarding flow.
 */
export function applyDevProfile(store: ProfileStore, storage: Storage = localStorage): void {
  const raw = storage.getItem(DEV_PROFILE_KEY);
  if (!raw) return;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isProfile(parsed)) return;
    // Applied on every start: keep a look set in the app since (the injected
    // profile normally has none).
    const appearance = parsed.appearance ?? store.getProfile(parsed.id)?.appearance;
    store.saveProfile(appearance ? { ...parsed, appearance } : parsed);
    store.setActiveProfile(parsed.id);
  } catch {
    // Ignore malformed dev data.
  }
}
