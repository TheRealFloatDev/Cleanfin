import type { ScreenRegistry } from '../router';
import { DetailScreen } from './detail/DetailScreen';
import { HomeScreen } from './home/HomeScreen';
import { LoginPasswordScreen } from './onboarding/LoginPasswordScreen';
import { LoginScreen } from './onboarding/LoginScreen';
import { ServerScreen } from './onboarding/ServerScreen';
import type { ScreenParams } from './params';
import { LibraryScreen } from './placeholders/Placeholders';
import { PlayerScreen } from './player/PlayerScreen';
import { ProfilesScreen } from './profiles/ProfilesScreen';
import { SearchScreen } from './search/SearchScreen';
import { SettingsScreen } from './settings/SettingsScreen';

/** Screen name → component. Every key of `ScreenParams` must be here (checked by the type). */
export const screens: ScreenRegistry<ScreenParams> = {
  onboarding: ServerScreen,
  login: LoginScreen,
  loginPassword: LoginPasswordScreen,
  profiles: ProfilesScreen,
  home: HomeScreen,
  detail: DetailScreen,
  player: PlayerScreen,
  library: LibraryScreen,
  search: SearchScreen,
  settings: SettingsScreen,
};
