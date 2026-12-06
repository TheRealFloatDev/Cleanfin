import type { ScreenRegistry } from '../router';
import { DetailScreen } from './detail/DetailScreen';
import { HomeScreen } from './home/HomeScreen';
import { OnboardingScreen } from './OnboardingScreen';
import type { ScreenParams } from './params';
import {
  LibraryScreen,
  PlayerScreen,
  SearchScreen,
  SettingsScreen,
} from './placeholders/Placeholders';
import { ProfilesScreen } from './ProfilesScreen';

/** Screen name → component. Every key of `ScreenParams` must be here (checked by the type). */
export const screens: ScreenRegistry<ScreenParams> = {
  onboarding: OnboardingScreen,
  profiles: ProfilesScreen,
  home: HomeScreen,
  detail: DetailScreen,
  player: PlayerScreen,
  library: LibraryScreen,
  search: SearchScreen,
  settings: SettingsScreen,
};
