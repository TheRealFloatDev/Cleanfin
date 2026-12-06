# @cleanfin/core

UI-free client logic: Jellyfin API client, auth / Quick Connect, profile store,
device-profile builder, playback decisions, progress reporting, settings model.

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

| Module          | Contents                                                                 |
| --------------- | ------------------------------------------------------------------------ |
| `src/api/`      | Generated Jellyfin DTO types (`generated/`) and internal aliases         |
| `src/http/`     | `fetch` client, auth header, query strings, error classes                |
| `src/server/`   | Address normalisation/candidates, version check, `connectToServer`       |
| `src/auth/`     | Password login, public users, logout, Quick Connect                      |
| `src/profiles/` | Persistent, subscribable profile store                                   |
| `src/library/`  | Domain types, DTO mapping, library queries, favourite/played             |
| `src/images/`   | Image URL builders with fallback chains, BlurHash access                 |
| `src/playback/` | Capabilities → `DeviceProfile`, PlaybackInfo → `PlaybackPlan`, reporting |
| `src/testing/`  | Test-only helpers (`fetch` mock, fixtures); not exported                 |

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
//   onUnauthorized: called once per client instance on the first 401 of a request made with a token
//   (token revoked/expired → e.g. go back to the login); instances from withAccessToken() inherit it.
createUserSession(profile, { device, client, fetch?, timeoutMs? }): UserSession  // { api, serverId, userId }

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
//   addRecentAddress(address), removeRecentAddress(address), clear()
```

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
//   ItemQuery { parentId?, includeItemTypes?, recursive?, sortBy?, sortOrder?, genres?, years?,
//               isPlayed? (false = unwatched), isFavorite?, searchTerm?, nameStartsWith?,
//               personIds?, startIndex?, limit?, fields? }
getFavorites(s, query?); searchItems(s, term, query?); getCollectionItems(s, boxSetId, query?)
getGenres(s, { parentId?, includeItemTypes? }): Promise<string[]>
setFavorite(s, itemId, isFavorite): Promise<UserData>
setPlayed(s, itemId, played): Promise<UserData>
```

- `Page<T> = { items, startIndex, totalCount }`
- `MediaItem { serverId, id, kind ('Movie' | 'Series' | 'Season' | 'Episode' | 'BoxSet' | …), name,
overview?, taglines, genres, studios, productionYear?, officialRating?, communityRating?,
durationSeconds?, seriesId?, seriesName?, seasonId?, indexNumber?, parentIndexNumber?,
childCount?, userData?, images: ItemImages, people: Person[], chapters: Chapter[],
mediaSources: MediaSource[] }`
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
//                  url (absolute, with api_key), protocol: 'http' | 'hls', container?, mediaSource,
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
ticksToSeconds(t); secondsToTicks(s); TICKS_PER_SECOND
```

`MediaCapabilities` mirrors the one in `@cleanfin/platform`, so
`await platform.getMediaCapabilities()` can be passed straight in. Fields used
by the profile builder:

- `video[].maxLevel` – codec level cap (Jellyfin notation); `video[].hdr` –
  per-codec HDR formats (absent = SDR only), intersected with the global `hdr`.
- `dolbyVision: { profiles, containers }` – `DOVI` (profile 5) is only allowed
  with profile 5, `DOVIWith{HDR10,HLG,SDR,HDR10Plus}` (8.x) only with profile 8.
  Without it, `'dolbyVision'` in `hdr` is ignored. HEVC with HDR10 also gets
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
selected. The token is only appended to URLs on the server (same origin and
path prefix). To switch to an audio/subtitle track that needs a different
delivery, call `getPlaybackInfo` again (and `stopTranscoding` for the old session).

### Errors

`CleanfinError` ← `NetworkError` (← `TimeoutError`, `ServerConnectionError { attempts }`),
`InsecureServerError { server, attempts }`,
`HttpError { status, body }` (← `UnauthorizedError`), `AbortedError` (name `AbortError`;
test with `isAbortError(e)`), `ServerTooOldError { version, minimumVersion }`,
`NotJellyfinServerError`, `AuthenticationError`, `QuickConnectDisabledError`,
`QuickConnectExpiredError`, `PlaybackError { code }`.
