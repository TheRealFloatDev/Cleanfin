/**
 * @cleanfin/core – UI-free, DOM-free client logic (Jellyfin API, auth,
 * profiles, device profile, playback decisions).
 *
 * Must not depend on `@cleanfin/platform`, `@cleanfin/ui` or any DOM API.
 * See README.md ("Public API") for an overview.
 */

// Shared service interfaces and models
export type { ServerInfo } from './server';
export type { Profile, ProfileAppearance, ProfileColor, ProfileUser } from './profile';
export {
  isProfileColor,
  MAX_PROFILE_NAME_LENGTH,
  normalizeProfileName,
  PROFILE_COLORS,
  profileDisplayName,
  profileId,
} from './profile';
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
export { quickConnectApprovalUrl, QUICK_CONNECT_CODE_PARAM_SINCE } from './auth/quick-connect-link';
export { checkAccessToken, type AccessCheck, type AccessCheckOptions } from './auth/session-check';

// Profiles
export {
  createProfileStore,
  PROFILE_STORE_KEY,
  PROFILE_STORE_VERSION,
  MAX_RECENT_ADDRESSES,
  type ProfileAppearancePatch,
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
  TrickplayResolution,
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
  getFirstEpisode,
  getLocalTrailers,
  getSimilarItems,
  getItems,
  getFavorites,
  searchItems,
  getCollectionItems,
  getGenres,
  getYears,
  type ItemQuery,
  type ListOptions,
  type NextUpOptions,
  type QueryOptions,
} from './library/queries';
export { getUserData, setFavorite, setPlayed } from './library/user-data';
export { getThemeSongs, themeSongUrl, type ThemeSong } from './library/theme-media';
export { toMediaItem, toLibrary, toTrickplay } from './library/mapping';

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
  pingPlaybackSession,
  playbackStateFromPlan,
  type PlaybackState,
} from './playback/reporting';
export {
  getMediaSegments,
  toMediaSegments,
  activeSegment,
  createSkipOfferTracker,
  type MediaSegment,
  type MediaSegmentType,
  type SkipOffer,
  type SkipOfferPolicy,
  type SkipOfferTracker,
} from './playback/segments';
export {
  getTrickplayInfo,
  selectTrickplayResolution,
  trickplayFrame,
  trickplayPreloadUrls,
  trickplayThumbnailIndex,
  trickplayTileUrl,
  type TrickplayFrame,
  type TrickplayInfo,
} from './playback/trickplay';
export {
  getEpisodeAfter,
  pickNextEpisode,
  nextUpStartSeconds,
  createNextUpCardTracker,
  shouldAskStillWatching,
  type NextEpisodeOptions,
  type NextUpCardState,
  type NextUpCardTracker,
  type NextUpTiming,
} from './playback/next-up';
export { normalizeLanguage, sameLanguage } from './playback/languages';
export {
  selectAudioStream,
  selectSubtitleStream,
  selectDefaultTracks,
  describeAudioTrack,
  describeSubtitleTrack,
  listAudioTracks,
  listSubtitleTracks,
  formatTrackLabel,
  channelLabel,
  isForcedStream,
  isSdhStream,
  isAudioStreamPlayable,
  requiresBurnIn,
  sensibleTrackTitle,
  type AudioPlayability,
  type DefaultTracks,
  type TrackSelectionOptions,
  type SubtitleMode,
  type TrackLabelTexts,
  type TrackOption,
  type TrackPreferences,
} from './playback/tracks';
export {
  parseWebVtt,
  parseCueText,
  parseTimestamp,
  createCueIndex,
  type CueIndex,
  type CueSpan,
  type SubtitleCue,
  type WebVttParseResult,
} from './playback/webvtt';

// Player
export {
  createPlayerController,
  resumePositionSeconds,
  nextFallbackStage,
  seekModeOf,
  usesServerEncoding,
} from './player/controller';
export { createPlayerApi, type PlayerApi } from './player/api';
export {
  createStopReportOutbox,
  isRetryableReportError,
  type PendingStop,
  type StopReportOutbox,
  type StopReportOutboxOptions,
  type StopReportState,
} from './player/stop-outbox';
export {
  isStaleSeekPosition,
  systemClock,
  type AudioTrackHint,
  type BackendAudioTrack,
  type VideoErrorEvent,
  type PlayerClock,
  type VideoBackend,
  type VideoBackendEvent,
  type VideoErrorCode,
  type VideoSource,
} from './player/backend';
export {
  scrubStep,
  DEFAULT_SCRUB_STEPS,
  type ScrubPolicy,
  type ScrubState,
} from './player/scrubber';
export type {
  FailureReason,
  FallbackState,
  RecoveryState,
  SkippedSubtitleNotice,
  FallbackStage,
  NextUpOffer,
  PlaybackAttempt,
  PlayerController,
  PlayerControllerDeps,
  PlayerError,
  PlayerErrorCode,
  PlayerSettings,
  PlayerSnapshot,
  PlayerStatus,
  QualityNotice,
  RebufferState,
  StartOptions,
  SubtitleState,
} from './player/types';
