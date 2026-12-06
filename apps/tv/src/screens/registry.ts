import type { ScreenRegistry } from '../router';
import { HomeScreen } from './HomeScreen';
import { OnboardingScreen } from './OnboardingScreen';
import type { ScreenParams } from './params';
import { PlayerScreen } from './player/PlayerScreen';
import { ProfilesScreen } from './ProfilesScreen';

/** Screen name → component. Every key of `ScreenParams` must be here (checked by the type). */
export const screens: ScreenRegistry<ScreenParams> = {
  onboarding: OnboardingScreen,
  profiles: ProfilesScreen,
  home: HomeScreen,
  player: PlayerScreen,
};
