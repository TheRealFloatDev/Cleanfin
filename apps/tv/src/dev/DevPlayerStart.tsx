import { createEffect, onCleanup, onMount, type JSX } from 'solid-js';
import { useRouter } from '../router';
import { useProfiles, useSession } from '../session';

/**
 * Development only: `?devProfile=<profileId>&devPlayer=<itemId>` activates a
 * stored profile and opens the player on top of home (`&devStart=0` starts
 * from the beginning). `scripts/dev-player-profile.mjs` prints the storage
 * entries of such a profile. Rendered behind `import.meta.env.DEV`, so
 * production bundles do not contain it.
 */
export function DevPlayerStart(): JSX.Element {
  const router = useRouter();
  const profiles = useProfiles();
  const session = useSession();
  const query = new URLSearchParams(location.search);
  const profileId = query.get('devProfile');
  const itemId = query.get('devPlayer');
  // After the shell's first effect run, so it sees the switch and resets to home.
  onMount(() => {
    if (profileId && profiles.snapshot().activeProfileId !== profileId) profiles.select(profileId);
  });
  let done = false;
  let timer: number | undefined;
  onCleanup(() => {
    window.clearTimeout(timer);
  });
  createEffect(() => {
    if (done || !itemId || !session()) return;
    done = true;
    // Retries while the shell's reset to home is still animating (push refused).
    const attempt = (tries: number): void => {
      const pushed = router.push('player', {
        itemId,
        startFromBeginning: query.get('devStart') === '0' ? true : undefined,
      });
      if (!pushed && tries > 0)
        timer = window.setTimeout(() => {
          attempt(tries - 1);
        }, 200);
    };
    timer = window.setTimeout(() => {
      attempt(20);
    }, 100);
  });
  return null;
}
