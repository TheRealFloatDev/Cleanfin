import { focusManager, QueryClient } from '@tanstack/solid-query';

/** Minimal visibility source (`platform.visibility`). */
export interface VisibilitySource {
  get(): 'visible' | 'hidden';
  subscribe(listener: (value: 'visible' | 'hidden') => void): () => void;
}

/** Defaults tuned for a TV: data changes rarely while the user browses. */
export const QUERY_DEFAULTS = {
  /** Lists and details stay fresh for 5 min (no refetch on every screen return). */
  staleTime: 5 * 60_000,
  /** Unused data is dropped after 10 min to keep memory flat on the TV. */
  gcTime: 10 * 60_000,
  retry: 1,
} as const;

/**
 * Query client for the app.
 *
 * - `networkMode: 'always'`: a LAN server works without internet, and
 *   `navigator.onLine` is not trustworthy on TVs – failures surface as errors.
 * - "Window focus" means app visibility: TanStack's `focusManager` is wired to
 *   `platform.visibility` (TV home button / app switch, browser tab) by
 *   {@link bindQueryFocusToVisibility}, so stale queries refetch when the
 *   user returns to the app, not on every DOM focus event.
 */
export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: QUERY_DEFAULTS.staleTime,
        gcTime: QUERY_DEFAULTS.gcTime,
        retry: QUERY_DEFAULTS.retry,
        refetchOnWindowFocus: true,
        refetchOnReconnect: true,
        networkMode: 'always',
      },
      mutations: {
        networkMode: 'always',
        retry: 0,
      },
    },
  });
}

/** Routes TanStack's focus detection through `visibility`. Returns a disposer. */
export function bindQueryFocusToVisibility(visibility: VisibilitySource): () => void {
  focusManager.setEventListener((handleFocus) => {
    handleFocus(visibility.get() === 'visible');
    return visibility.subscribe((state) => {
      handleFocus(state === 'visible');
    });
  });
  return () => {
    // Back to "always focused"; no window listeners.
    focusManager.setEventListener(() => undefined);
    focusManager.setFocused(undefined);
  };
}

/**
 * Query key scoped to a profile. Every key the app uses starts with the
 * profile id, so data of one profile can never show up in another.
 */
export function profileQueryKey(profileId: string, ...parts: readonly unknown[]): unknown[] {
  return ['profile', profileId, ...parts];
}
