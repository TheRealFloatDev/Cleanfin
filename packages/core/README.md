# @cleanfin/core

UI-free client logic: Jellyfin API client, auth / Quick Connect, profile store,
device-profile builder, playback decisions, progress reporting, media segments,
trickplay, next-up, track selection, WebVTT parsing and the player state machine.

## Rules

- **No DOM.** Core must run unchanged in a browser, a Web Worker, Node (tests)
  and must stay portable in concept to a future native client.
- **No dependency on `@cleanfin/platform` or `@cleanfin/ui`.** Platform-specific
  services come in through the interfaces defined here (`KeyValueStorage`,
  `DeviceInfo`, …). The platform adapters satisfy them structurally; the
  compile-time check lives in `apps/tv/src/platform-contract.ts`.

## How "no DOM" is enforced

`tsconfig.json` uses `"lib": ["ES2020", "WebWorker"]` instead of `DOM`.
The WebWorker lib contains exactly the web APIs core needs – `fetch`,
`Request`/`Response`/`Headers`, `AbortController`, `URL`/`URLSearchParams`,
`TextEncoder`, timers, `console` – but no `document`, `window`, `HTMLElement`
or `localStorage`, so DOM usage is a type error. `"types": []` keeps
`@types/node` out as well.

The WebWorker lib also declares a few worker-only globals (`self`,
`postMessage`, `importScripts`, `navigator`, `location`, `indexedDB`,
`caches`); ESLint forbids those in `packages/core` via `no-restricted-globals`.

Note: when `apps/tv` type-checks, core's sources are compiled with the app's
DOM lib. That is fine – the check above runs on `pnpm --filter @cleanfin/core typecheck`
(part of `pnpm typecheck`).

Tests run in Vitest's `node` environment (Node 22 has `fetch`).

Chromium 79: `eslint-plugin-compat` catches many unsupported APIs, but not
all of them (e.g. `AbortSignal.timeout`/`AbortSignal.any`, `signal.reason` are
not flagged). Core links signals and timeouts by hand (`src/util/abort.ts`).

## Layout

| Module          | Contents                                                                                                                                     |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/api/`      | Generated Jellyfin DTO types (`generated/`) and internal aliases                                                                             |
| `src/http/`     | `fetch` client, auth header, query strings, error classes                                                                                    |
| `src/server/`   | Address normalisation/candidates, version check, `connectToServer`                                                                           |
| `src/auth/`     | Password login, public users, logout, Quick Connect                                                                                          |
| `src/profiles/` | Persistent, subscribable profile store                                                                                                       |
| `src/library/`  | Domain types, DTO mapping, library queries, favourite/played                                                                                 |
| `src/images/`   | Image URL builders with fallback chains, BlurHash access                                                                                     |
| `src/playback/` | Capabilities → `DeviceProfile`, PlaybackInfo → `PlaybackPlan`, reporting, media segments, trickplay, next-up, track selection/labels, WebVTT |
| `src/player/`   | `VideoBackend` contract, scrubbing model, `createPlayerController` (state machine)                                                           |
| `src/testing/`  | Test-only helpers (`fetch` mock, fixtures, player fakes); not exported                                                                       |

## Generated API types

`src/api/generated/jellyfin-openapi.ts` is generated from the official
Jellyfin OpenAPI spec (10.11.11, `components.schemas` only) and checked in:

```sh
# default spec from api.jellyfin.org (NODE_USE_ENV_PROXY=1 behind a proxy)
pnpm --filter @cleanfin/core generate:api
# or a local file / other URL
pnpm --filter @cleanfin/core generate:api ./jellyfin-openapi-10.11.x.json
```

The raw DTOs stay internal; the public API exposes the domain types below.

## Public API

Everything is exported from `@cleanfin/core`. All network functions accept
`{ signal?: AbortSignal }` and throw the errors listed at the end. Times are
in **seconds** in the public API (ticks only on the wire).

### Setup and server connection

```ts
createApiClient({ address, accessToken?, device: DeviceInfo, client: ClientInfo, fetch?, timeoutMs?,
                  onUnauthorized?: (e: UnauthorizedError) => void }): ApiClient
//   ApiClient: { address, accessToken, device, client, withAccessToken(t), authorizationHeader(),
//                url(path, query?, { withToken? }), get/post/delete<T>(path, { query?, body?, signal?, timeoutMs? }) }
//   url(…, { withToken: true }) appends `ApiKey=<token>`. Jellyfin 10.11 always accepts `ApiKey`;
//   the legacy `api_key` only while `EnableLegacyAuthorization` is on (default on in 10.11, can be
//   switched off), so core never sends `api_key`.
//   onUnauthorized: called once per client instance on the first 401 of a request made with a token
//   (token revoked/expired → e.g. go back to the login); instances from withAccessToken() inherit it.
createUserSession(profile, { device, client, fetch?, timeoutMs?, onUnauthorized? }): UserSession
//   { api, serverId, userId }; onUnauthorized is passed to createApiClient

getServerAddressCandidates(input: string): string[]
//   '192.168.1.10' → ['http://192.168.1.10:8096', 'http://192.168.1.10', 'https://…:8920', 'https://…']
//   'media.example.com/jf' → https first; explicit scheme/port is respected; '/web/…' is stripped
normalizeServerAddress(url: string): string | null
connectToServer(input, { device, client, fetch?, signal?, timeoutMs?, allowInsecure? = false }): Promise<ServerInfo>
//   probes all candidates in parallel, best-ranked answer wins; ServerInfo { id, name, address, version }
//   address = final URL after redirects (canonical). Plain http is accepted silently only for
//   local-network hosts (isLocalNetworkHost) or when the input itself starts with 'http://';
//   a public host that only answers on http throws InsecureServerError { server, attempts } —
//   ask the user, then retry with allowInsecure: true.
fetchServerInfo(address, options): Promise<ServerInfo>   // one exact address, follows redirects
isLocalNetworkHost(host): boolean  // localhost, single label, .local/.lan/.home/.internal/.home.arpa,
                                   // RFC 1918, 127/8, 169.254/16, 100.64/10, ::1, fc00::/7, fe80::/10
compareVersions(a, b): -1 | 0 | 1
isSupportedServerVersion(v): boolean                     // >= MIN_SERVER_VERSION ('10.11.0')
```

### Auth

```ts
getPublicUsers(api): Promise<PublicUser[]>              // { id, name, primaryImageTag?, serverId, hasPassword }
authenticateByName(api, username, password): Promise<AuthResult>  // { accessToken, serverId, user: ProfileUser }
getCurrentUser(api): Promise<ProfileUser>               // validates a stored token
logout(api): Promise<void>                              // revokes the token server-side
createProfile(server: ServerInfo, auth: AuthResult, now?): Profile

isQuickConnectEnabled(api): Promise<boolean>
startQuickConnect(api): Promise<QuickConnectSession>    // { code, secret, waitForAuthorization(opts?) }
qc.waitForAuthorization({ signal?, initialIntervalMs? = 2000, maxIntervalMs? = 8000,
                          backoffFactor? = 1.25, timeoutMs? = 600000 }): Promise<AuthResult>
// low level: checkQuickConnect(api, secret), authenticateWithQuickConnect(api, secret),
//            waitForQuickConnect(api, secret, opts)
quickConnectApprovalUrl(server, code): string | null
// → `{address}/web/#/quickconnect?code=123456` (jellyfin-web ≥ 10.9 pre-fills the
//   code; older: without `?code`); null for loopback addresses a phone cannot open
```

Quick Connect polling treats network errors, timeouts, 5xx and 429 as
transient and keeps polling with backoff until `timeoutMs`; then it throws the
last transient error (or `QuickConnectExpiredError` if the last poll
succeeded). Only other 4xx (e.g. 404 = code expired server-side) or an abort end
it early. The secret (and `api_key`/`ApiKey`/`Token`) is redacted in all error
messages and `url` fields (`redactUrl(url)`).

Typical flow:

```ts
const server = await connectToServer(input, { device, client });
const api = createApiClient({ address: server.address, device, client });
const qc = await startQuickConnect(api); // show qc.code
const auth = await qc.waitForAuthorization({ signal });
store.saveProfile(createProfile(server, auth));
```

### Profiles

```ts
createProfileStore(storage: KeyValueStorage, { key?, now? }?): ProfileStore
//   get(): ProfileStoreSnapshot { profiles (most recently used first), activeProfileId,
//                                 activeProfile, recentAddresses, status: ProfileStoreStatus,
//                                 backupKey: string | null }
//   subscribe(listener) => unsubscribe   (Subscribable<ProfileStoreSnapshot>, no initial call)
//   getProfile(id), saveProfile(profile), removeProfile(id), setActiveProfile(id | null),
//   updateProfileAppearance(id, { displayName?, color?, avatar? })   (null resets a field)
//   addRecentAddress(address), removeRecentAddress(address), clear()
profileDisplayName(profile): string   // custom name (appearance.displayName), else user.name
PROFILE_COLORS, isProfileColor(value), MAX_PROFILE_NAME_LENGTH (24)
```

`Profile.appearance` (`{ displayName?, color?, avatar?: 'image' | 'color' }`) is
local to the client and never sent to the server. Invalid fields are dropped
one by one when reading; the store version stays 1.

Persisted as versioned JSON under `cleanfin.profiles`. `status`:

- `ok` – data read as is (or nothing stored).
- `repaired` – unparseable data or invalid entries were dropped. Before the
  first write the original raw value is copied to `cleanfin.profiles.backup`
  (or `….backup.<timestamp>` if taken; then `backupKey` is set). If the backup
  cannot be written, the main key is not overwritten either.
- `newerVersion` – written by a newer app version: the store works on an empty
  state in memory and never writes, so the data survives a downgrade.
- `unavailable` – storage could not be read; starts empty, writes are still attempted.

### Library (all take a `UserSession`, return domain types carrying `serverId`)

```ts
getLibraries(s): Promise<Library[]>                     // { serverId, id, name, type?, images }
getResumeItems(s, { limit?, parentId?, fields? }): Promise<Page<MediaItem>>
getNextUp(s, { limit?, seriesId?, parentId?, enableResumable?, enableRewatching? }): Promise<Page<MediaItem>>
getLatestItems(s, libraryId, { limit?, includeItemTypes?, groupItems? }): Promise<MediaItem[]>
getItem(s, itemId): Promise<MediaItem>                  // details: mediaSources, streams, chapters, people
getSeasons(s, seriesId): Promise<MediaItem[]>
getEpisodes(s, seriesId, { seasonId?, startIndex?, limit? }): Promise<Page<MediaItem>>
getNextEpisode(s, seriesId): Promise<MediaItem | undefined>  // in progress → next unwatched → first
getSimilarItems(s, itemId, { limit? }): Promise<MediaItem[]>
getItems(s, query: ItemQuery): Promise<Page<MediaItem>>
//   ItemQuery { parentId?, includeItemTypes?, recursive?, sortBy?, sortOrder? (one, or one per
//               sortBy key), genres?, years?,
//               isPlayed? (false = unwatched), isFavorite?, searchTerm?, nameStartsWith?,
//               personIds?, startIndex?, limit?, fields? }
getFavorites(s, query?); searchItems(s, term, query?); getCollectionItems(s, boxSetId, query?)
getGenres(s, { parentId?, includeItemTypes? }): Promise<string[]>
getYears(s, { parentId?, includeItemTypes? }): Promise<number[]>   // `/Years`, ascending
setFavorite(s, itemId, isFavorite): Promise<UserData>
setPlayed(s, itemId, played): Promise<UserData>
getThemeSongs(s, itemId, { signal? }): Promise<ThemeSong[]>   // { id, name, durationSeconds? }; inherits from the series
themeSongUrl(api, songId, userId): string                     // /Audio/{id}/universal (mp3 fallback, 320 kbit/s)
```

- `Page<T> = { items, startIndex, totalCount }`
- `MediaItem { serverId, id, kind ('Movie' | 'Series' | 'Season' | 'Episode' | 'BoxSet' | …), name,
overview?, taglines, genres, studios, productionYear?, officialRating?, communityRating?,
durationSeconds?, seriesId?, seriesName?, seasonId?, indexNumber?, parentIndexNumber?,
childCount?, userData?, images: ItemImages, people: Person[], chapters: Chapter[],
mediaSources: MediaSource[], trickplay: { [mediaSourceId]: TrickplayResolution[] } }`
  (`trickplay` only from `getItem`; `TrickplayResolution { width, height, tileWidth, tileHeight,
thumbnailCount, intervalSeconds, bandwidth? }`, sorted by width)
- `UserData { isFavorite, played, playCount, positionSeconds, playedPercentage?, unplayedItemCount? }`
- `MediaSource { id, container?, bitrate?, durationSeconds?, supportsDirectPlay, …, streams }`
- `MediaStream { index, type: 'video' | 'audio' | 'subtitle' | 'other', codec?, language?,
displayTitle?, width?, height?, bitDepth?, videoRangeType?, channels?, spatialFormat?,
isTextSubtitle?, deliveryMethod?, … }`
- `Person { serverId, id, name, type, role?, primaryImageTag?, blurHash? }`,
  `Chapter { index, name?, startSeconds, imageTag? }`

### Images

```ts
getItemImageUrl(api, item, 'Primary' | 'Backdrop' | 'Logo' | 'Thumb',
                { maxWidth?, maxHeight?, fillWidth?, fillHeight?, quality?, blur?, format?,
                  fallback? = true, preferSeriesArt? = false, backdropIndex? }): string | undefined
getItemBlurHash(item, kind, resolveOptions?): string | undefined
resolveItemImage(item, kind, opts?): ImageRef | undefined
buildImageUrl(api, ref, opts?): string
getUserAvatarUrl(api, { id, primaryImageTag? }, opts?): string | undefined
getPersonImageUrl(api, person, opts?); getChapterImageUrl(api, itemId, chapter, opts?)
```

Fallbacks: `Primary` own → parent → series; `Thumb` own → episode still →
series thumb → own backdrop → series backdrop (`preferSeriesArt` puts series
art before the still); `Backdrop` own → series; `Logo` own → series. The first
argument only needs `{ address }` (an `ApiClient` or `ServerInfo` works).

### Playback

```ts
buildDeviceProfile(caps: MediaCapabilities, options?: DeviceProfileOptions): DeviceProfile
//   options: { maxStreamingBitrate? = caps.maxStreamingBitrate ?? DEFAULT_MAX_STREAMING_BITRATE (400 Mbit/s),
//              maxAudioChannels? = 6, transcodingMaxAudioChannels? (8 with eac3 passthrough, 6 with ac3, else 2),
//              canSwitchAudioTracks? = caps.canSwitchAudioTracks ?? false, hlsSegmentContainer? = 'mp4',
//              allowHevcInHls? = true (fMP4, and TS if caps list 'ts'), allowAv1InHls? = false,
//              videoLevels? (> caps maxLevel > estimate), dolbyVisionContainers? (> caps.dolbyVision.containers),
//              dolbyVisionFallback? = true, dolbyVisionMkvStrategy?: 'remux' | 'hdr10Fallback' | 'directPlay' = 'remux' }
getSupportedVideoRangeTypes(codec, hdr, { profiles?, fallback? = true }?): VideoRangeType[]
getPlaybackInfo(s, itemId, { deviceProfile, startSeconds?, audioStreamIndex?,
                             subtitleStreamIndex? = -1 (off), mediaSourceId?, maxStreamingBitrate?,
                             enableDirectPlay?, enableDirectStream?, enableTranscoding?,
                             allowVideoStreamCopy?, allowAudioStreamCopy? }): Promise<PlaybackPlan>
//   PlaybackPlan { itemId, method: 'directPlay' | 'directStream' | 'transcode',
//                  url (absolute, with ApiKey), protocol: 'http' | 'hls', container?, mediaSource,
//                  playSessionId?, transcodeReasons (informational), isVideoDirect, isAudioDirect
//                  (boolean | undefined), audioStream?, subtitleStream?, subtitleBurnedIn,
//                  burnInSubtitleIndexes, startSeconds,
//                  externalSubtitles: { index, url (VTT), format, language?, displayTitle?,
//                                       isDefault, isForced, isHearingImpaired }[] }
playbackStateFromPlan(plan): PlaybackState
reportPlaybackStart(s, state)
reportPlaybackProgress(s, { ...state, positionSeconds, isPaused })   // every ~10 s and on changes
reportPlaybackStopped(s, { itemId, mediaSourceId?, playSessionId?, positionSeconds, failed? })
stopTranscoding(s, playSessionId)
pingPlaybackSession(s, playSessionId)   // POST /Sessions/Playing/Ping – keeps a transcode alive
                                        // (server kill timer: ~60 s HLS) before anything is reported
ticksToSeconds(t); secondsToTicks(s); TICKS_PER_SECOND
```

`MediaCapabilities` mirrors the one in `@cleanfin/platform`, so
`await platform.getMediaCapabilities()` can be passed straight in. Fields used
by the profile builder:

- `video[].maxLevel` – codec level cap (Jellyfin notation); `video[].hdr` –
  per-codec HDR formats (absent = SDR only), intersected with the global `hdr`.
- `dolbyVision: { profiles, containers }` – `DOVI` (profile 5) is only allowed
  with profile 5, `DOVIWith{HDR10,HLG,SDR,HDR10Plus}` (8.x) only with profile 8.
  Without it, `'dolbyVision'` in `hdr` is ignored. An empty `profiles` or
  `containers` list counts as "no Dolby Vision"; `'hls'` in `containers` is
  ignored (HLS is a protocol; its segment container `mp4`/`ts` decides). HEVC with HDR10 also gets
  `DOVIWithEL`, `DOVIWithELHDR10Plus` and `DOVIInvalid` (HDR10 base layer).
- `audioMaxChannels` – per-codec limit, effective `min(audioMaxChannels[codec], maxAudioChannels)`.
- `canSwitchAudioTracks` – see the option above.

Dolby Vision in containers outside `dolbyVision.containers` (MKV on webOS <
25): with the default `dolbyVisionMkvStrategy: 'remux'` no `DOVI*` stream is
direct-played from them; the server remuxes to fMP4 HLS, copies the video and
(because the HLS profile lists the `DOVI*` range types for `mp4`) tags it
`dvh1`, so DV is kept. If the codec cannot be copied into the HLS segment
container, `remux` degrades to `hdr10Fallback`.

`directStream` means the server only repackages (video and audio copied);
`transcode` means at least one of them is re-encoded or that is undecidable.
`isVideoDirect`/`isAudioDirect` are predicted from the transcoding URL's
parameters with the server's stream-copy rules (`true` copy, `false`
re-encode, `undefined` unknown); `TranscodeReasons` only says why direct play
failed. `getPlaybackInfo` sends `SubtitleStreamIndex=-1` unless a subtitle is
chosen, so the server never picks (and burns in) a default subtitle;
`burnInSubtitleIndexes` lists the subtitle streams that would be burned in if
selected. The token (`ApiKey`) is only appended to URLs on the server (same
origin and path prefix). To switch to an audio/subtitle track that needs a different
delivery, call `getPlaybackInfo` again (and `stopTranscoding` for the old session).

### Media segments (Jellyfin 10.10+)

```ts
getMediaSegments(s, itemId, { types?: MediaSegmentType[], signal? }): Promise<MediaSegment[]>
//   GET /MediaSegments/{itemId}?includeSegmentTypes=…; sorted by start; invalid ones dropped
//   MediaSegment { id, itemId, type: 'Intro' | 'Outro' | 'Recap' | 'Preview' | 'Commercial' | 'Unknown',
//                  startSeconds, endSeconds }
activeSegment(segments, positionSeconds): MediaSegment | undefined   // start ≤ t < end, last start wins
createSkipOfferTracker(segments, { types? = Intro/Recap/Preview/Commercial/Outro,
                                   minDurationSeconds? = 3, visibleSeconds? = 8,
                                   minRemainingSeconds? = 2 }?): SkipOfferTracker
//   update(position) → SkipOffer | undefined  { segment, targetSeconds (= end), shownAtSeconds, hideAtSeconds }
//   offer, dismiss(): boolean, accept(): number | undefined (seek target), reset(segments)
```

Skip rules: the button appears when playback enters an eligible segment
(wherever it enters), disappears after `visibleSeconds` of **playback** time
or at the segment end, and is not offered again for a segment that was
skipped, dismissed or timed out – until the position jumps back by more than
1 s to before that segment's end (rewinding into it re-offers it). Segments
shorter than `minDurationSeconds` and offers with less than
`minRemainingSeconds` left are ignored. Feed only settled positions (the
controller does not feed positions while a seek is in flight).

### Trickplay (Jellyfin 10.9+)

```ts
getTrickplayInfo(api, item /* from getItem */, mediaSourceId?, targetWidth? = 320): TrickplayInfo | undefined
//   TrickplayInfo = TrickplayResolution & { itemId, mediaSourceId, thumbnailsPerTile, tileCount,
//                   urlPrefix, urlSuffix }   (plain data)
//   Sprites: GET /Videos/{itemId}/Trickplay/{width}/{index}.jpg?mediaSourceId=…&ApiKey=… (needs the token)
selectTrickplayResolution(resolutions, targetWidth)   // smallest ≥ target, else the widest
trickplayFrame(info, positionSeconds): TrickplayFrame
//   { url, tileIndex, thumbnailIndex, x, y, w, h, spriteWidth, spriteHeight }
//   Show as a w×h box with background-image url, background-position -x -y,
//   background-size spriteWidth×spriteHeight (every sprite, the last one too, is padded
//   by Jellyfin to the full tileWidth×tileHeight grid).
trickplayPreloadUrls(info, positionSeconds, radius? = 1): string[]  // current sprite first, then neighbours
trickplayTileUrl(info, index); trickplayThumbnailIndex(info, positionSeconds)  // clamped
```

The manifest is `BaseItemDto.Trickplay = { [mediaSourceId]: { [width]: TrickplayInfoDto } }`
(`Interval` in ms). Media source ids are matched with and without dashes.

### Next up / autoplay

```ts
getEpisodeAfter(s, episode, { skipSpecials? = false, signal? }): Promise<MediaItem | undefined>
//   GET /Shows/{seriesId}/Episodes?startItemId={id}&isMissing=false&limit=20 → pickNextEpisode
pickNextEpisode(episodes /* server order, containing the current */, currentId, { skipSpecials? })
//   crosses season boundaries; undefined after the last episode; specials (season 0) follow only
//   where the server lists them inline ("display specials within seasons")
nextUpStartSeconds(durationSeconds, segments, { secondsBeforeEnd? = 30, minOutroFraction? = 0.5 })
//   start of the last Outro segment (ignored if it starts before 50 % of the duration),
//   else duration - secondsBeforeEnd
createNextUpCardTracker({ startSeconds, countdownSeconds? = 10, countdown: boolean,
                          maxStepSeconds? = 3 }): NextUpCardTracker
//   update(position) → { visible, remainingSeconds (undefined without countdown), due };
//   countdown runs on continuous playback time (pausing pauses it); a position jump larger than
//   maxStepSeconds (seek inside the credits) restarts it instead of consuming it – feed positions
//   at least every maxStepSeconds; dismiss() until the position goes back before startSeconds;
//   setCountdown(enabled) restarts it
shouldAskStillWatching(autoStartedInARow, limit)   // limit > 0 && count >= limit
```

### Tracks

```ts
type SubtitleMode = 'off' | 'always' | 'forcedOnly' | 'foreignAudio'
TrackPreferences { audioLanguage?, subtitleLanguage?, subtitleMode, preferSdh? = false,
                   autoSelectBurnIn? = false }
TrackSelectionOptions { capabilities?: AudioPlayability }   // AudioPlayability = Pick<MediaCapabilities, 'audio' | 'audioPassthrough'>
selectAudioStream(source, prefs, options?: TrackSelectionOptions): MediaStream | undefined
selectSubtitleStream(source, prefs, audioStream): MediaStream | undefined
selectDefaultTracks(source, prefs, options?: TrackSelectionOptions): DefaultTracks
//   DefaultTracks { audioStreamIndex: number | undefined, subtitleStreamIndex: number /* -1 = off */,
//                   skippedSubtitleStreamIndex?: number }
requiresBurnIn(stream): boolean                     // image subtitles, ASS/SSA (prediction; the plan decides)
isAudioStreamPlayable(stream, caps): boolean        // codec in caps.audio or caps.audioPassthrough
normalizeLanguage(code) /* de, de-DE, ger, deu → 'deu'; und → undefined */; sameLanguage(a, b)
```

- Audio: tracks in the preferred language (server default among them, then
  default-flagged, then the first non-commentary one); otherwise the server's
  `defaultAudioStreamIndex`, the default flag, the first non-commentary track.
  **With `options.capabilities`** (the controller always passes them):
  commentary / audio description last, then tracks the device decodes or
  passes through (e.g. AC3/EAC3 on webOS) before ones it cannot (DTS-HD,
  TrueHD); among equally playable tracks **of the preferred language** the
  better one wins (Atmos/DTS:X, then channels, then lossless), then the order
  above. Without a language match there is no quality ranking (server default
  / flags decide among playable tracks). An explicit choice
  (`StartOptions.audioStreamIndex`, `selectAudioTrack`) always wins.
- Burn-in (`autoSelectBurnIn`, default `false`): if the mode picks a subtitle
  that must be burned in (`requiresBurnIn`), an equivalent text subtitle (same
  language, same forced/full kind; SDH preference respected) is chosen
  instead, else none, and `skippedSubtitleStreamIndex` names the skipped one.
  `true` restores burning in automatically.
- `always`: preferred subtitle language (plain before SDH unless `preferSdh`,
  then server default, then default flag; forced ones only if nothing else),
  else the server's `defaultSubtitleStreamIndex`, else a default-flagged one;
  without a language preference the first plain subtitle.
- `forcedOnly`: forced subtitles (flag or "Forced" in the title) in the audio
  language, then in the preferred subtitle language, then untagged forced ones.
- `foreignAudio`: if the audio language is known and differs from the
  preferred subtitle language (or, without one, the preferred audio language):
  full subtitles in that language (forced as fallback); otherwise like `forcedOnly`.

Labels (`TrackOption`): `listAudioTracks(source, { capabilities? })`,
`listSubtitleTracks(source, { burnInSubtitleIndexes? })`,
`describeAudioTrack`, `describeSubtitleTrack`:

```ts
TrackOption { index, type: 'audio' | 'subtitle', language? (ISO 639-2/T), title?, displayTitle? (server),
              codec? ('Dolby Digital+', 'Dolby TrueHD', 'DTS-HD MA', 'AAC', 'SRT', 'PGS', …),
              channels? ('Mono', 'Stereo', '5.1', '7.1', …), atmos, dtsX, isDefault, isForced, isSdh,
              isExternal, isText, requiresTranscode, label }
formatTrackLabel(track, { languageName?(code), unknownLanguage?, forced?, sdh?, atmos?, dtsX?,
                          transcode?, burnIn? }?): string
//   'Deutsch · Dolby Digital+ · 5.1 · Atmos' / 'English · PGS · Forced · Burn-in'
```

`requiresTranscode`: subtitles in `PlaybackPlan.burnInSubtitleIndexes`
(burned in → video transcode); audio whose codec the capabilities neither
decode nor pass through. `label` is an English fallback; pass translations and
a language-name function to `formatTrackLabel` for the UI. Atmos is detected
from `spatialFormat` or "Atmos" in profile/title; SDH from
`isHearingImpaired` or SDH/CC in the title.

### Subtitles (WebVTT)

```ts
parseWebVtt(text): { cues: SubtitleCue[] (sorted), skipped: number }
//   SubtitleCue { id?, startSeconds, endSeconds, text ('\n' between lines),
//                 spans: CueSpan[] { text, italic, bold, underline }, position: 'top' | 'bottom' }
createCueIndex(cues): { cues, activeAt(seconds): readonly SubtitleCue[] }   // binary search
parseCueText(raw): CueSpan[]; parseTimestamp('01:02:03.456'): number | undefined
```

Never throws: missing header, SRT-style `,` decimals and cue numbers, CRLF,
BOM, `NOTE`/`STYLE`/`REGION` blocks, unclosed tags, broken blocks (skipped and
counted) are tolerated. `<i>`, `<b>`, `<u>` become span flags; other tags
(`<c.class>`, `<v Name>`, `<font …>`, timestamps `<00:01.500>`) and `{\an8}`
leftovers are dropped; only real tags count (`<` + letter-initial name, or
`</name>`, or a timestamp), so a literal `<` (`5 < 6 and 7 > 3`) stays text;
entities are decoded. `activeAt` keeps unusually long cues (> 30 s and > 4×
the median duration, e.g. a sign shown for the whole film) in a separate list,
so one of them does not turn every lookup into a walk back to it; results are
in start order. Only the `line` setting is used: a percentage < 50 or a small
non-negative line number → `top`, else `bottom`. `activeAt` returns the same
empty array instance when nothing is active (cheap change detection).

### Player

```ts
createPlayerController({
  session: UserSession,
  backend: VideoBackend,                      // the <video> adapter, see below
  getCapabilities: () => MediaCapabilities | Promise<MediaCapabilities>,  // called per item
  settings: PlayerSettings | (() => PlayerSettings),   // read at each use
  clock?: PlayerClock,                        // { now, setTimeout, clearTimeout }; default global timers
  api?: Partial<PlayerApi>,                   // override single server calls (tests, caching)
  fetch?: FetchFn,                            // for subtitle files
  log?: (message, detail?) => void,           // default console.warn
}): PlayerController
```

`PlayerSettings`: `tracks: TrackPreferences`, `autoplayNextEpisode`,
`maxStreamingBitrate?`, `deviceProfile?: DeviceProfileOptions` (e.g.
`dolbyVisionMkvStrategy`), `stillWatchingAfterEpisodes? = 3` (0 = never),
`nextUpCountdownSeconds? = 10`, `nextUp?: NextUpTiming`,
`skip?: SkipOfferPolicy`, `resumeMinSeconds? = 10`, `resumeMaxFraction? = 0.9`,
`progressIntervalMs? = 10000`, `scrub?: ScrubPolicy`, `trickplayWidth? = 320`,
`skipSpecials? = false`, and the watchdog / recovery settings:

| Setting                   | Default | Meaning                                                                                                                                        |
| ------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `loadTimeoutMs`           | 30000   | Direct play / static file: no `loaded` within this long after `load()` → failed (next stage).                                                  |
| `encodedLoadTimeoutMs`    | 60000   | Remux/transcode (e.g. 4K remux over HLS, slow first segment): no `loaded` within this long → reloaded once at the same stage, then next stage. |
| `startTimeoutMs`          | 20000   | After `loaded`, while it should play: no position progress → failed (server-encoded: one reload first).                                        |
| `stallTimeoutMs`          | 30000   | After progress: `buffering` this long without position progress or backend events → reload at the same position. `0` = off.                    |
| `maxRecoveryAttempts`     | 3       | Reloads of the same stage for network errors / stalls before escalating.                                                                       |
| `recoveryBackoffMs`       | 2000    | First reload immediately, then after 2 s, 4 s, … (max 15 s).                                                                                   |
| `tracks.autoSelectBurnIn` | `false` | See Tracks: automatic choice never burns in a subtitle unless `true`.                                                                          |

Backend `progress` events restart the load / start / stall timers.

`PlayerController` is a `Subscribable<PlayerSnapshot>` (`get()`,
`subscribe(listener)` without initial call; a new immutable snapshot on every
change, including every position update). Commands – all safe in every state
(no-ops where meaningless, never throw):

| Command                                                                                                                | Effect                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `start(itemOrId, { startSeconds?, resume? = true, mediaSourceId?, audioStreamIndex?, subtitleStreamIndex?, paused? })` | Ends the current item (reports `stopped`), fetches details (`getItem`), picks start position and tracks, loads. Resolves when the stream is handed to the backend or failed; never rejects.                  |
| `play()`, `pause()`, `togglePlay()`                                                                                    | Intent (`playWhenReady`). In `ended`, `play()` restarts the item from 0.                                                                                                                                     |
| `seek(s)`, `seekBy(delta)`                                                                                             | Clamped to [0, duration]. Queued while loading. In `ended`, restarts the item at `s`.                                                                                                                        |
| `setRate(r)`                                                                                                           | Kept across stream restarts.                                                                                                                                                                                 |
| `scrubStep(±1)`, `scrubRelease()`, `scrubCommit()`, `scrubCancel()`                                                    | Remote scrubbing (below). `scrubCommit`/`scrubCancel` return whether a scrub was active (to consume OK/Back).                                                                                                |
| `selectAudioTrack(index)`, `selectSubtitleTrack(index \| -1)`                                                          | Stream indexes as in `MediaStream.index`.                                                                                                                                                                    |
| `skipSegment()`, `dismissSkip()`                                                                                       | Skip button. Skipping an outro that runs to the end with a next episode starts it.                                                                                                                           |
| `playNext()`, `dismissNextUp()`, `confirmStillWatching()`                                                              | Next-up card / "still watching?". After `dismissNextUp()` the card does not come back at the end and skipping the outro only seeks.                                                                          |
| `holdNextUp(held)`                                                                                                     | The UI covers the card (panel open): the countdown is held and `ended` does not autoplay; releasing restarts the countdown in full.                                                                          |
| `flushReports(): Promise<void>`                                                                                        | Sends pending stop reports now (keepalive), bypassing the report queue. For `pagehide` / app close after `suspend()`, or when the network is back. Never rejects.                                            |
| `notifyUserActivity()`                                                                                                 | Counts as input for "still watching?" (all commands above do too).                                                                                                                                           |
| `retry()`                                                                                                              | In `error`: restarts at the last position from the first fallback stage; if the item details never arrived (`getItem` failed), repeats the original `start()`.                                               |
| `suspend()`, `resume()`                                                                                                | App hidden / visible (platform visibility signal). `suspend()` works in every active state, also while the item details are still loading; no-op in `idle`/`error`/`ended`/`suspended`/`stopped`.            |
| `stop(): Promise<void>`                                                                                                | Ends everything; idempotent (same promise); resolves after the final reports. Terminal: the controller emits `status: 'stopped'` once and never changes again; create a new one for the next player session. |

#### States

```
idle ─start→ loading ─loaded→ ready ─playing→ playing ⇄ paused
                │                 (paused start: loading → paused)
                │                 playing ─waiting→ buffering ─playing→ playing
                │                 playing/paused ─seek→ seeking ─seeked / restarted stream plays→ playing/paused
                │                 network error / stall / slow server start / error after progress
                │                   → loading + `recovery` (same stage, same position, backoff) → …
                │                 other stream errors, exhausted reloads → loading (next fallback stage)
                │                 track change needing a restart → loading → …
                ├─ all stages fail / server refuses / request fails → error ─retry→ loading
                │  playing ─ended→ ended ─(autoplay)→ loading (next episode)
                │  any ─suspend→ suspended ─resume→ loading
                └─ any ─stop→ stopped (terminal)
```

#### Snapshot (`PlayerSnapshot`)

`status`, `item` (details once loaded), `plan` (method, `transcodeReasons`,
`mediaSource` streams/codecs, `isVideoDirect`/`isAudioDirect` – for the stats
overlay), `stage` (`'direct' | 'remux' | 'transcode'`), `attempts`
(`{ stage, method, error?: { code, detail?, reason?, httpStatus? } }[]`, one
per stream load of the item, reloads included), `seekMode` (`'native' | 'restart'`), `streamOffsetSeconds`,
`positionSeconds` (item time; the target while seeking), `durationSeconds`,
`bufferedSeconds`, `playWhenReady`, `rate`, `seekTargetSeconds`, `scrub`
(`ScrubState { positionSeconds, originSeconds, direction, stepSeconds, … }` →
show trickplay at `scrub.positionSeconds`), `audioTracks`/`subtitleTracks`
(`TrackOption[]`, incl. burn-in/transcode marks), `audioStreamIndex`,
`subtitle` (`{ index, status: 'off' | 'loading' | 'ready' | 'error' |
'burnedIn' | 'pending' }`), `activeCues` (client-rendered `SubtitleCue[]` at
the position), `segments`, `activeSegment`, `skipOffer` (hidden while the
next-up card covers an outro), `nextUp` (`{ episode, visible,
countdownSeconds }` – `countdownSeconds` only while the countdown runs),
`stillWatchingPrompt`, `trickplay` (`TrickplayInfo` of the playing media
source), `error` (`{ code: 'playbackFailed' | 'notPlayable' |
'requestFailed', message, cause?, reason? }`). Chapters are in `item.chapters`.

Optional fields (additive; may be absent on hand-made snapshots):

- `recovery?: RecoveryState` – `{ attempt, maxAttempts, reason, retryAtMs }`
  while the controller reconnects / reloads the same stage (`status:
'loading'`): show "Reconnecting… (attempt 2 of 3)". `reason`:
  `FailureReason` = `'network' | 'stall' | 'loadTimeout' | 'startTimeout' |
'decode' | 'notSupported' | 'unknown'`. `retryAtMs` (clock ms) while
  waiting for the backoff. Cleared once playback progresses again, on
  escalation or a final error.
- `fallback?: FallbackState` – `{ from, to, reason }` while the next stage
  loads after the current one failed for good ("Adjusting playback…").
  Distinct from `recovery` (same stage reloaded). Cleared once playback
  progresses, on a final error and at the end.
- `skippedSubtitle?: SkippedSubtitleNotice` – `{ index, forced, reason:
'burnIn' }`: the preferences would have switched on this subtitle, but it
  would be burned in (video transcode) and has no text equivalent. The UI can
  hint "Forced subtitles available"; `selectSubtitleTrack(index)` enables it.
  Cleared by any subtitle selection.

`PlaybackAttempt.error.reason` and `PlayerError.reason` carry the same
`FailureReason` (a stall is reported with `code: 'network'`, a load timeout
with `code: 'startTimeout'`, so the existing `code` values stay the same).

#### Flows

- **Start**: `getItem` (+ capabilities) → start position: `startSeconds`, else
  the resume position unless below `resumeMinSeconds` or beyond
  `resumeMaxFraction` of the duration, else 0 → default tracks
  (`selectDefaultTracks(source, prefs, { capabilities })`, overridable: audio
  ranked by playability on this device, see Tracks; an automatic subtitle that
  would be burned in is replaced by a text equivalent or skipped →
  `skippedSubtitle`) → segments and the next episode are fetched in the
  background → `getPlaybackInfo` (subtitle index only for subtitles that must
  be burned in; text subtitles are always requested as `-1` and rendered by
  the client) → `backend.load`.
- **Direct play and the audio track**: a direct-play file plays its default
  audio stream. If another track is selected (user choice or ranking), the
  controller switches it in the backend right after `loaded`, before
  `play()`. If that is impossible (`canSwitchAudioTracks` off, no
  `setAudioTrack`, or the track's codec is not in
  `capabilities.audio`/`audioPassthrough`), the item starts as a **remux**
  with `AudioStreamIndex` instead of direct play; if the backend refuses or
  later reports `audioTrackFailed`, the stream restarts as remux at the same
  position.
- **Errors, recovery and fallback**: every failure is classified
  (`FailureReason`):
  - `network` (backend `error` with `code: 'network'` or `transient: true`,
    except `fatal`/HTTP 4xx other than 404/408/429) and `stall`: the **same
    stage** is reloaded at the current position up to `maxRecoveryAttempts`
    times (backoff `recoveryBackoffMs`; `snapshot.recovery` shows it). The
    budget is refilled after 30 s of playback. When exhausted: next stage,
    but **never into a video transcode** – then `status: 'error'` with
    `reason`.
  - `loadTimeout` / `startTimeout` on a server-encoded stream (slow first
    segment): one reload of the same stage, then the next stage. On direct
    play / static files: next stage at once.
  - `decode` / `notSupported` / `unknown`: next stage at once (one reload
    first if the stream had already played for a while).
  - Watchdog phases: `load()` → `loaded` within `loadTimeoutMs` (direct /
    static) or `encodedLoadTimeoutMs` (remux/transcode); `loaded` → position
    progress within `startTimeoutMs` (only while it should play); afterwards
    `buffering` without progress for `stallTimeoutMs`. Paused time does not
    count; backend `progress` events restart the timers.
  - Stages: `direct` → `remux` (`enableDirectPlay: false`) → `transcode` (no
    direct stream, no video/audio stream copy). A stage is skipped when the
    server returns the same URL as the failed one, or when the plan already
    was a full transcode. The position is kept. `attempts` shows every load
    (with `error.reason`/`httpStatus`); only when nothing is left:
    `status: 'error'`.
- **Seek**: `seekMode: 'native'` (direct play, static files, HLS – Jellyfin's
  HLS playlists span the whole item): `backend.seek(target - offset)`.
  `restart` (progressive transcode): new `getPlaybackInfo` with the target as
  `StartTimeTicks` (also appended to the URL), backend loaded at 0, and
  **position = `streamOffsetSeconds` + backend time**.
- **Scrubbing** (Left/Right): `scrubStep` moves only `scrub.positionSeconds`;
  steps 10 s, 30 s after 1.5 s of holding, 60 s after 4 s, 120 s after 8 s
  (key repeats within 600 ms form one hold; a direction change or pause
  restarts it). `scrubRelease()` seeks after 800 ms unless another step comes;
  `scrubCommit()` (OK) seeks now; `scrubCancel()` (Back) drops it. Forward
  steps stop at `duration − ScrubPolicy.endMarginSeconds` (default 5 s), so a
  scrub never ends the item by accident.
- **Waiting during a seek / start**: a `waiting` while `seeking` / `loading`
  is remembered; if `seeked` arrives without data the status becomes
  `buffering` and the stall watchdog runs (also for `seeking` itself).
- **Audio change**: in the backend (`setAudioTrack(position, hint)`) when the
  plan is direct play, `capabilities.canSwitchAudioTracks`, the target codec
  is in `capabilities.audio`/`audioPassthrough` (otherwise silence/no
  decoder: DTS, TrueHD on webOS without passthrough) and the backend agrees;
  `position` comes from `getAudioTracks()` when the backend has it (matched
  by order and language), else the embedded order. Otherwise the stream
  restarts at the current position with `AudioStreamIndex`.
- **Subtitle change**: text subtitles (in `plan.externalSubtitles`) are
  downloaded (WebVTT), parsed and shown via `activeCues` without a restart;
  subtitles that must be burned in (PGS/VobSub/ASS) restart the stream with
  the index; leaving a burned-in subtitle restarts without it. In `restart`
  seek mode the server cuts external subtitles at the stream start
  (`/Subtitles/{i}/{startTicks}/Stream.vtt`, cue times relative to it): the
  controller shifts them by that offset (`subtitleUrlOffsetSeconds(url)`) and
  caches per offset.
- **Track changes while a PlaybackInfo request is in flight** re-request with
  the new tracks.
- **Ended**: `stopped` is reported with the duration as position (the server
  marks the item played). With a next episode, autoplay on and the card not
  dismissed, the next episode starts through the same controller – unless
  `stillWatchingAfterEpisodes` episodes in a row were started automatically
  without user input: then `stillWatchingPrompt` is set (`confirmStillWatching()`
  continues). The next-up card appears at `nextUpStartSeconds` with a
  countdown of `nextUpCountdownSeconds` seconds of **continuous** playback (a
  seek or position jump > 3 s restarts it; no countdown when autoplay is off
  or the question is due); at zero the next episode starts. Whenever the
  next episode replaces a finished one (countdown, `ended`, skip outro,
  `playNext()` in the credits, `confirmStillWatching()`), the old item's
  `stopped` carries the duration, so the server marks it played.
- **Suspend/resume**: `suspend()` reports `stopped` (position saved on the
  server), stops the transcode and `backend.unload()`s; `resume()` restarts
  the item at that position with the same tracks and play/pause intent. While
  the item details are still loading, `suspend()` aborts and `resume()`
  repeats the original `start()`.
- **Retry**: `retry()` after a final error restarts at the last position
  from the first fallback stage (recovery budget reset); if `getItem` failed,
  it repeats the original `start()`.

#### Reporting

One reporting session per item: `reportPlaybackStart` at the first `playing`
event, or at the first `seeked` after a `playing` (backends may emit
`playing` before `seeked`; either order works). Until then, server-encoded
streams are kept alive with `POST /Sessions/Playing/Ping?playSessionId=`
every `progressIntervalMs` (`PlayerApi.pingSession`, optional), so a paused
or slow-starting transcode is not killed by the server (HLS jobs die after
60 s without ping/progress). `reportPlaybackProgress` every `progressIntervalMs` while playing,
paused or buffering, on pause/resume, after seeks, after track changes and
after any stream restart (carrying the new `PlaySessionId` and method – no
second `start`); `reportPlaybackStopped` when the item ends, on `stop()`,
`suspend()`, when another item starts (incl. next episode) and on a final
error (`failed: true`) – only if `start` was reported. The stop names the
last _reported_ play session. `stopTranscoding(playSessionId)` is sent for
every server-encoded stream (remux/transcode, not static files) that was
handed to the backend, when it is replaced or the item ends. Reports are
serialised in order on a queue; failures are logged, never thrown.

**Stop reports survive the app**: every `stopped` goes through a
`StopReportOutbox` (`deps.stopOutbox`, default: in memory;
`createStopReportOutbox({ send, storage?, key?, maxEntries? = 20, maxAgeMs? =
3 d, maxAttempts? = 8 })` persists it in a `KeyValueStorage`). It is sent as a
`keepalive` fetch (`reportPlaybackStopped(session, state, { keepalive: true })`,
also the default `PlayerApi.reportStopped`), so it survives `pagehide`.
Entries that fail with a retryable error (network, 408/429/5xx –
`isRetryableReportError`) stay and are re-sent after the next successful
report, by `flushReports()`, or by the next controller using the same storage.
Every
asynchronous answer (item, PlaybackInfo, segments, next episode, subtitles) is
checked against the current item/stream session and dropped when stale;
in-flight requests are aborted via `AbortSignal` on stop/switch.

#### `VideoBackend` (implemented by the app's `<video>` adapter)

```ts
interface VideoBackend {
  load(source: VideoSource): void;
  unload(): void;
  play(): void;
  pause(): void;
  seek(seconds: number): void;          // backend timeline
  setRate(rate: number): void;
  setAudioTrack?(position: number, hint?: AudioTrackHint): boolean;
  getAudioTracks?(): readonly BackendAudioTrack[];   // optional, new
  readonly currentTime: number;          // backend timeline, seconds
  readonly duration: number;             // NaN if unknown
  subscribe(listener: (event: VideoBackendEvent) => void): () => void;
  destroy(): void;
}
VideoSource { url, kind: 'file' | 'hls', mimeType?, startSeconds }
BackendAudioTrack { id: string, language?: string, label?: string, enabled: boolean }
AudioTrackHint { language?: string, id?: string, streamIndex: number }
```

Event order contract: after `play()` the backend may emit `playing` and
`seeked` in either order. At the end of media, **no `paused` right before
`ended`** (`<video>` fires `pause` then `ended`; the adapter should drop that
`pause`). The controller tolerates a `paused` within the last ~1.5 s by
waiting briefly for `ended`. Optional events may be omitted entirely.

Commands are synchronous fire-and-forget; results arrive as events.

- `load(source)`: replace the current source (stop it; **no event of the old
  source may be emitted after `load()`/`unload()` returns** – guard listeners
  with a load counter), start loading the new one **paused**. `kind: 'hls'`
  → native HLS (webOS) or hls.js; `'file'` → `src`. `mimeType` is a hint
  (`video/mp4`, `video/x-matroska`, `video/webm`, `video/mp2t`,
  `application/x-mpegURL`). `startSeconds` is in the backend timeline: seek
  there before playback starts (`loadedmetadata` → `currentTime`, or hls.js
  `startPosition`) and emit `loaded` only once positioned. The controller
  calls `play()` itself.
- `unload()`: release decoder and network (remove `src`, `load()`), stay usable.
- `play()`: start/resume; a rejected `video.play()` promise is reported as `paused`.
- `pause()`, `seek(s)`, `setRate(r)`: as on `<video>`.
- `setAudioTrack(position, hint?)`: optional; `position` is the 0-based index
  in `getAudioTracks()` when the backend implements it, else among the
  source's embedded audio streams in stream order (= `video.audioTracks`
  order). `hint` (language, id from `getAudioTracks`, Jellyfin stream index)
  lets the adapter double-check. Enable that track, disable the others,
  return `true`; return `false` when not possible (then the controller
  restarts the stream server-side). If it fails only later, emit
  `audioTrackFailed`.
- `getAudioTracks()`: optional; the tracks the platform exposes
  (`video.audioTracks`), in its order.
- `destroy()`: release everything for good (called by `stop()`), idempotent.

Events (`VideoBackendEvent`), always emitted asynchronously, positions in the
backend timeline (seconds):

| Event                                                                                                                                         | When                                                                                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{ type: 'loaded', durationSeconds }`                                                                                                         | Once per `load()`: metadata known, positioned at `startSeconds`, first frame decodable (`canplay`). `durationSeconds` may be `NaN`/`Infinity` (progressive transcodes).                  |
| `{ type: 'playing' }`                                                                                                                         | Playback (again) advancing: after `play()`, after buffering (`playing`).                                                                                                                 |
| `{ type: 'paused' }`                                                                                                                          | Paused (`pause`), by `pause()` or the platform. Not at the end.                                                                                                                          |
| `{ type: 'waiting' }`                                                                                                                         | Stalled for data while not paused (`waiting`/`stalled`).                                                                                                                                 |
| `{ type: 'seeked', positionSeconds }`                                                                                                         | A `seek()` completed (`seeked`); one per seek (the last wins).                                                                                                                           |
| `{ type: 'timeupdate', positionSeconds, bufferedSeconds }`                                                                                    | `timeupdate` (≥ every ~500 ms while playing, and after seeks). `bufferedSeconds` = end of the buffered range containing the position (= position if none).                               |
| `{ type: 'ended' }`                                                                                                                           | End of media (`ended`).                                                                                                                                                                  |
| `{ type: 'error', code: 'network' \| 'decode' \| 'notSupported' \| 'unknown', detail?, httpStatus?, fatal?, transient? }` (`VideoErrorEvent`) | Fatal for the current source (`MediaError` 2/3/4, fatal hls.js errors after its own recovery). The controller reloads (network) or loads the next fallback stage or gives up, see Flows. |
| `{ type: 'progress', bufferedSeconds?, loadedBytes? }` (optional)                                                                             | Data arrives (`progress`, hls.js fragment loaded). Restarts the load / start / stall watchdogs.                                                                                          |
| `{ type: 'audioTrackChanged', position }` (optional)                                                                                          | The platform confirmed a track switch.                                                                                                                                                   |
| `{ type: 'audioTrackFailed', position, detail? }` (optional)                                                                                  | A switch accepted by `setAudioTrack` failed later (no sound / track vanished). The controller restarts the stream server-side with that track.                                           |

`PlayerClock`/`systemClock`, `PlayerApi`/`createPlayerApi(session, { fetch? })`,
`scrubStep(state, { direction, now, currentSeconds, durationSeconds?, policy? })`,
`resumePositionSeconds(item, { minSeconds?, maxFraction? })`,
`nextFallbackStage(stage, plan)`, `seekModeOf(plan)` and
`usesServerEncoding(plan)` are exported for tests and custom UIs.

#### Änderungen für Backend-Adapter (Player review fixes)

All changes are **additive and optional**; an existing adapter keeps working
unchanged and the controller tolerates every new field/event being absent.
What an adapter should do to get the full benefit:

1. **Suppress `paused` right before `ended`** (`<video>` fires `pause` then
   `ended`). The controller tolerates it within the last ~1.5 s (it waits
   briefly for `ended`), but a clean sequence avoids a short "paused" state.
2. **`playing`/`seeked` order** is free: emit both as they happen.
3. **Error details** (`VideoErrorEvent`): set `httpStatus` when known
   (hls.js `response.code`, failed segment/playlist load), `transient: true`
   for connection drops / timeouts the source may recover from, `fatal: true`
   for errors no reload can fix (e.g. 401/403). Without them, `code:
'network'` counts as transient.
4. **`progress` event** (optional): emit on `progress` / hls.js `FRAG_LOADED`
   so slow 4K remux starts and long buffering are not mistaken for a hang.
5. **Audio tracks** (optional): implement `getAudioTracks()` from
   `video.audioTracks`; `setAudioTrack(position, hint)` now receives a hint
   (`language`, `id`, `streamIndex`); emit `audioTrackChanged` when the switch
   is confirmed and `audioTrackFailed` when a switch accepted with `true`
   fails later (the controller then remuxes with that track).
6. Nothing else changed: `load`/`unload`/`play`/`pause`/`seek`/`setRate`/
   `destroy`, the existing events and `VideoSource` are as before.

UI-side additions in the snapshot (all optional): `recovery` (reconnect
indicator), `fallback` (next stage loading), `skippedSubtitle` (hint that a
forced/burn-in subtitle exists), `error.reason`,
`attempts[].error.reason`/`httpStatus`. `nextUp` keeps its object identity
while nothing in it changes (no re-render per position update).

The adapter should **not** run its own stall timer: the controller's
watchdogs (load / start / stall, restarted by `progress`) are the only ones.
A decode error is recovered at most once by the adapter (hls.js
`recoverMediaError`, shared budget) before it is reported.

### Errors

`CleanfinError` ← `NetworkError` (← `TimeoutError`, `ServerConnectionError { attempts }`),
`InsecureServerError { server, attempts }`,
`HttpError { status, body }` (← `UnauthorizedError`), `AbortedError` (name `AbortError`;
test with `isAbortError(e)`), `ServerTooOldError { version, minimumVersion }`,
`NotJellyfinServerError`, `AuthenticationError`, `QuickConnectDisabledError`,
`QuickConnectExpiredError`, `PlaybackError { code }`.
