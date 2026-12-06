/**
 * @cleanfin/core – UI-free, DOM-free client logic (Jellyfin API, auth,
 * profiles, device profile, playback decisions).
 *
 * Must not depend on `@cleanfin/platform`, `@cleanfin/ui` or any DOM API.
 * See README.md ("Public API") for an overview.
 */

// Shared service interfaces and models
export type { ServerInfo } from './server';
export type { Profile, ProfileUser } from './profile';
export { profileId } from './profile';
export type { KeyValueStorage } from './storage';
export type { DeviceInfo, ClientInfo } from './device';
export type { Subscribable } from './util/subscribable';
export { TICKS_PER_SECOND, ticksToSeconds, secondsToTicks } from './util/ticks';

// HTTP
export {
  createApiClient,
  DEFAULT_TIMEOUT_MS,
  type ApiClient,
  type ApiClientOptions,
  type FetchFn,
  type HttpMethod,
  type RequestOptions,
} from './http/client';
export type { QueryParams, QueryValue } from './http/query';
export { buildAuthorizationHeader } from './http/authorization';
export {
  CleanfinError,
  AbortedError,
  NetworkError,
  TimeoutError,
  HttpError,
  UnauthorizedError,
  ServerTooOldError,
  NotJellyfinServerError,
  isAbortError,
  redactUrl,
} from './http/errors';
export { createUserSession, type UserSession } from './session';

// Server connection
export {
  normalizeServerAddress,
  getServerAddressCandidates,
  isLocalNetworkHost,
  DEFAULT_HTTP_PORT,
  DEFAULT_HTTPS_PORT,
} from './server/address';
export {
  MIN_SERVER_VERSION,
  compareVersions,
  isSupportedServerVersion,
  parseVersion,
} from './server/version';
export {
  connectToServer,
  fetchServerInfo,
  ServerConnectionError,
  InsecureServerError,
  type ConnectOptions,
  type ConnectAttempt,
} from './server/connect';

// Auth
export {
  authenticateByName,
  getPublicUsers,
  getCurrentUser,
  logout,
  createProfile,
  AuthenticationError,
  type AuthResult,
  type PublicUser,
} from './auth/users';
export {
  isQuickConnectEnabled,
  startQuickConnect,
  checkQuickConnect,
  authenticateWithQuickConnect,
  waitForQuickConnect,
  QuickConnectDisabledError,
  QuickConnectExpiredError,
  type QuickConnectSession,
  type QuickConnectPollOptions,
} from './auth/quick-connect';

// Profiles
export {
  createProfileStore,
  PROFILE_STORE_KEY,
  PROFILE_STORE_VERSION,
  MAX_RECENT_ADDRESSES,
  type ProfileStore,
  type ProfileStoreOptions,
  type ProfileStoreSnapshot,
  type ProfileStoreStatus,
} from './profiles/store';

// Library
export type {
  Chapter,
  ImageType,
  ItemImages,
  ItemKind,
  ItemSortField,
  Library,
  LibraryType,
  MediaItem,
  MediaSource,
  MediaStream,
  MediaStreamType,
  Page,
  Person,
  PersonType,
  SubtitleDelivery,
  UserData,
  VideoRangeType,
} from './library/types';
export {
  getLibraries,
  getResumeItems,
  getNextUp,
  getLatestItems,
  getItem,
  getSeasons,
  getEpisodes,
  getNextEpisode,
  getSimilarItems,
  getItems,
  getFavorites,
  searchItems,
  getCollectionItems,
  getGenres,
  type ItemQuery,
  type ListOptions,
  type NextUpOptions,
  type QueryOptions,
} from './library/queries';
export { setFavorite, setPlayed } from './library/user-data';
export { toMediaItem, toLibrary } from './library/mapping';

// Images
export {
  resolveItemImage,
  buildImageUrl,
  getItemImageUrl,
  getBlurHash,
  getItemBlurHash,
  getUserAvatarUrl,
  getPersonImageUrl,
  getChapterImageUrl,
  type ImageHost,
  type ImageRef,
  type ImageUrlOptions,
  type ImageResolveOptions,
  type ImageSource,
  type ItemImageKind,
} from './images/urls';

// Playback
export type {
  AudioCodec,
  ContainerFormat,
  DolbyVisionSupport,
  HdrFormat,
  MediaCapabilities,
  VideoCodec,
  VideoCodecSupport,
} from './playback/capabilities';
export {
  buildDeviceProfile,
  getSupportedVideoRangeTypes,
  DEFAULT_MAX_STREAMING_BITRATE,
  type DeviceProfile,
  type DeviceProfileOptions,
  type DolbyVisionMkvStrategy,
  type VideoRangeTypeOptions,
} from './playback/device-profile';
export {
  getPlaybackInfo,
  normalizePlaybackInfo,
  PlaybackError,
  type ExternalSubtitle,
  type PlaybackInfoOptions,
  type PlaybackMethod,
  type PlaybackPlan,
  type TranscodeReason,
} from './playback/playback-info';
export {
  reportPlaybackStart,
  reportPlaybackProgress,
  reportPlaybackStopped,
  stopTranscoding,
  playbackStateFromPlan,
  type PlaybackState,
} from './playback/reporting';
