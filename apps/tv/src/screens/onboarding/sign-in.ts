import {
  AuthenticationError,
  createProfile,
  createUserSession,
  isAbortError,
  logout,
  NetworkError,
  UnauthorizedError,
  type AuthResult,
  type ServerInfo,
} from '@cleanfin/core';
import { CLIENT_INFO } from '../../bootstrap';
import { usePlatformServices } from '../../platform/context';
import { useRouter } from '../../router';
import { useProfiles } from '../../session';
import { useExpiredProfiles } from '../profiles/session-expiry';

/**
 * Finishes a successful sign-in: stores the profile (token included, never
 * logged), clears a "signed out" mark and makes it active. The shell then
 * resets the stack to `home`; if the profile was active already (nothing
 * changes for the shell) this resets to `home` itself. A token it replaces
 * (re-sign-in of an existing profile) is revoked on the server, best effort.
 */
export function useCompleteSignIn(): (server: ServerInfo, auth: AuthResult) => void {
  const profiles = useProfiles();
  const router = useRouter();
  const expired = useExpiredProfiles();
  const { device } = usePlatformServices();
  return (server, auth) => {
    const created = createProfile(server, auth);
    const previous = profiles.store.getProfile(created.id);
    // A new sign-in replaces token and user data; the local look stays.
    const profile = previous?.appearance
      ? { ...created, appearance: previous.appearance }
      : created;
    if (previous && previous.accessToken !== profile.accessToken) {
      const old = createUserSession(previous, { device, client: CLIENT_INFO, timeoutMs: 5000 });
      void logout(old.api).catch(() => undefined);
    }
    expired.clear(profile.id);
    const wasActive = profiles.activeProfile()?.id === profile.id;
    profiles.save(profile, { activate: true });
    if (wasActive) router.reset('home');
  };
}

export type SignInProblem = 'aborted' | 'credentials' | 'unreachable' | 'failed';

/** Maps an error of `authenticateByName` to what the password form shows. */
export function classifySignInError(error: unknown): SignInProblem {
  if (isAbortError(error)) return 'aborted';
  if (error instanceof UnauthorizedError || error instanceof AuthenticationError) {
    return 'credentials';
  }
  if (error instanceof NetworkError) return 'unreachable';
  return 'failed';
}
