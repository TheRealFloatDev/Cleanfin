import {
  AuthenticationError,
  createProfile,
  isAbortError,
  NetworkError,
  UnauthorizedError,
  type AuthResult,
  type ServerInfo,
} from '@cleanfin/core';
import { useRouter } from '../../router';
import { useProfiles } from '../../session';
import { useExpiredProfiles } from '../profiles/session-expiry';

/**
 * Finishes a successful sign-in: stores the profile (token included, never
 * logged), clears a "signed out" mark and makes it active. The shell then
 * resets the stack to `home`; if the profile was active already (nothing
 * changes for the shell) this resets to `home` itself.
 */
export function useCompleteSignIn(): (server: ServerInfo, auth: AuthResult) => void {
  const profiles = useProfiles();
  const router = useRouter();
  const expired = useExpiredProfiles();
  return (server, auth) => {
    const profile = createProfile(server, auth);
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
