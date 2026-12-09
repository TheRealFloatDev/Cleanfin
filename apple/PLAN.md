# Cleanfin for Apple platforms – plan

Status: **planned**. Nothing under `apple/` is built yet. This document is the handover for
whoever starts the native apps; it is meant to be enough to begin milestone M0 without any
other context.

Conventions used below:

- **Decision** – settled by the project owner; do not reopen without the owner.
- **Proposal** – a recommendation; confirm or change it in the planning step.
- **Assumption (validate)** – could not be verified while writing this plan; check it in
  the simulator or on a device before relying on it.
- File references are repository-relative, with a symbol (function, constant) or a line
  number. The web code is the behavioural reference: when this plan and the code disagree,
  read the code.

## Contents

1. [Purpose and scope](#1-purpose-and-scope)
2. [Architecture](#2-architecture)
3. [Playback on Apple platforms](#3-playback-on-apple-platforms)
4. [Behaviour reference (from the TV app)](#4-behaviour-reference-from-the-tv-app)
5. [Not in v1, and later](#5-not-in-v1-and-later)
6. [Design language](#6-design-language)
7. [Milestones (tvOS v1)](#7-milestones-tvos-v1)
8. [Tooling](#8-tooling)
9. [Licence](#9-licence)
10. [Open decisions](#10-open-decisions)
11. [How to start](#11-how-to-start)

---

## 1. Purpose and scope

Cleanfin is a calm, content-first Jellyfin client. The existing app (`apps/tv`, SolidJS) runs
on LG webOS and is packaged for Tizen. The Apple apps bring the same experience to Apple
devices as **native Swift/SwiftUI apps**.

**Decisions**

- Native Swift and SwiftUI, one shared Swift code base for tvOS, iOS/iPadOS and macOS.
- Order: **Apple TV first**, then iPhone/iPad, then Mac.
- Same monorepo, folder `apple/`, **outside the pnpm workspace** (no `package.json` here;
  `pnpm-workspace.yaml` only lists `packages/*` and `apps/*`).
- Playback with Apple's player (AVFoundation/AVKit). Whatever AVPlayer cannot play directly
  (e.g. MKV) is remuxed or transcoded by the Jellyfin server. No VLC/mpv for now, but the
  player sits behind an interface so a second engine could be added later.
- tvOS v1 = the core of the TV app: sign-in (Quick Connect and password), profiles ("Who's
  watching?"), home, details, libraries, search, player with audio/subtitle selection, skip
  intro, next-episode card, "Are you still watching?".
- Not in v1: navigation sounds, profile customisation (name/colour/avatar), special/advanced
  settings (see [section 5](#5-not-in-v1-and-later)).
- Licence GPL-3.0-only plus an additional permission for App Store/TestFlight distribution
  (see [section 9](#9-licence)).
- An Apple Developer account exists; TestFlight is used to share builds with friends.
- Minimum Jellyfin server: **10.11.0**, same as the TV app
  (`packages/core/src/server/version.ts` → `MIN_SERVER_VERSION`).

**Proposal: minimum OS versions** (confirm against the installed Xcode; Apple aligned the
version numbers of all its platforms to the year in 2025, so "26" is the 2025 release)

| Platform     | Proposed minimum | Reasoning                                                                                                                                                                                                                                                                                                                                    |
| ------------ | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| tvOS         | 26               | Small, enthusiast audience (TestFlight friends). Apple TVs update quickly and every model that runs tvOS 26 is supported. One release back from the newest SDK keeps the newest SwiftUI focus and Observation APIs while not forcing the very latest release. If Xcode ships an older SDK than expected, use the newest available minus one. |
| iOS / iPadOS | 26               | Same SwiftUI feature level as tvOS keeps the shared code free of `#available` branches.                                                                                                                                                                                                                                                      |
| macOS        | 26               | Same reason; the Mac app comes last, so revisit then.                                                                                                                                                                                                                                                                                        |

If a friend's device cannot update, lowering to the previous major release (e.g. tvOS 18) is
the fallback; SwiftUI's `@Observable` (tvOS 17+) is the hard floor for the architecture below.

## 2. Architecture

### 2.1 Layout (proposal)

```
apple/
  README.md, PLAN.md, LICENSE-APP-STORE.md
  Cleanfin.xcodeproj            one project, one app target per platform
  CleanfinKit/                  local Swift package (shared code)
    Package.swift
    Sources/CleanfinKit/        UI-free logic (the counterpart of packages/core)
    Sources/CleanfinUI/         shared SwiftUI building blocks (artwork, tiles, rows, tokens)
    Tests/CleanfinKitTests/
  Apps/
    tvOS/                       tvOS app target: navigation, layout, player chrome
    iOS/                        later
    macOS/                      later
  Config/
    Base.xcconfig               committed: bundle id prefix placeholder, versions
    Signing.example.xcconfig    committed template
    Signing.local.xcconfig      NOT committed (team id), ignored via *.local.xcconfig
```

One Xcode project (or a workspace that contains the project and the local package) with a
target per platform. A plain Xcode project plus a local Swift package needs no extra tools;
XcodeGen or Tuist are possible but add a dependency (open decision, default: plain Xcode).

### 2.2 CleanfinKit (shared, UI-free)

The same split as the web code: `packages/core` holds logic without UI or DOM
(`packages/core/README.md`, section "Rules"); CleanfinKit holds logic without SwiftUI. It
must compile for macOS so its tests run with `swift test` without a simulator.

| Module            | Contents                                                                                                                                            | Web counterpart                                                                                                                       |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| API access        | HTTP client, `Authorization` header, errors (401 → session expired)                                                                                 | `packages/core/src/http/client.ts`, `packages/core/src/http/authorization.ts`                                                         |
| Server            | address normalisation and candidates, parallel probing, version check                                                                               | `packages/core/src/server/address.ts`, `packages/core/src/server/connect.ts`                                                          |
| Auth              | password sign-in, public users, Quick Connect polling, approval link, logout                                                                        | `packages/core/src/auth/`                                                                                                             |
| Profile store     | profiles (server + user + token), active profile, recent addresses; **tokens in the Keychain**, the rest in a versioned JSON file or `UserDefaults` | `packages/core/src/profiles/store.ts`, `packages/core/src/profile.ts`                                                                 |
| Settings          | the v1 subset of the settings model with defaults, tolerant parsing, versioning                                                                     | `apps/tv/src/settings/model.ts`                                                                                                       |
| Library           | domain types (`MediaItem`, `MediaSource`, `MediaStream`, `UserData` …), queries, favourite/played                                                   | `packages/core/src/library/`                                                                                                          |
| Images            | image URL builders with fallback chains, BlurHash                                                                                                   | `packages/core/src/images/urls.ts`                                                                                                    |
| Playback decision | capabilities → device profile, PlaybackInfo → plan, fallback stages, track selection                                                                | `packages/core/src/playback/device-profile.ts`, `packages/core/src/playback/playback-info.ts`, `packages/core/src/playback/tracks.ts` |
| Reporting         | start/progress/stopped, ping, stop transcoding, persistent stop outbox                                                                              | `packages/core/src/playback/reporting.ts`, `packages/core/src/player/stop-outbox.ts`                                                  |
| Media segments    | segments, skip-offer tracker                                                                                                                        | `packages/core/src/playback/segments.ts`                                                                                              |
| Next up           | next episode, card timing, countdown tracker, still-watching rule                                                                                   | `packages/core/src/playback/next-up.ts`                                                                                               |
| Player controller | the state machine that drives a `PlaybackEngine` (see 2.4)                                                                                          | `packages/core/src/player/controller.ts`                                                                                              |

Use Swift concurrency (`async`/`await`, cancellation via `Task`), `@Observable` models for
state the UI reads, value types for domain data, and dependency injection for clock,
network and storage so the logic is testable (the web controller takes a `PlayerClock`
and fakes for the same reason: `packages/core/src/testing/player-fakes.ts`).

### 2.3 Shared SwiftUI vs platform-specific

- **Shared (CleanfinUI):** artwork view with BlurHash placeholder, poster and landscape
  tiles, progress bar, row (rail) and grid containers, design tokens (colours, type roles,
  radii, motion), localised strings.
- **Per platform:** navigation structure (tvOS: top tab bar; iOS: tab bar / sidebar on
  iPad; macOS: sidebar), layout metrics, focus handling, player chrome.

### 2.4 Player behind an interface

Mirror the web split between the controller (`createPlayerController` in
`packages/core/src/player/controller.ts`) and the backend (`VideoBackend` in
`packages/core/src/player/backend.ts`). In Swift, a protocol (working name
`PlaybackEngine`) with `load(source)`, `unload()`, `play()`, `pause()`, `seek(to:)`,
`setRate(_:)`, optional audio-track switching, current time/duration and an event stream
(`loaded`, `playing`, `paused`, `waiting`, `seeked`, `timeupdate`, `ended`, `error`,
`progress`). v1 has one implementation on `AVPlayer`; a VLC/mpv engine could implement
the same protocol later. The controller (fallback stages, reporting, segments, next up)
must not know which engine runs.

The event contract in `packages/core/README.md` ("`VideoBackend`") is a good template,
including the rule that no event of an old source may arrive after `load()`/`unload()`.

### 2.5 Jellyfin Swift SDK or hand-written client

Facts (checked on the GitHub page of `jellyfin/jellyfin-sdk-swift` while writing this plan):

- Licence **MPL-2.0**. MPL-2.0 is compatible with GPL-3.0 (MPL 2.0 section 3.3, unless a
  file is marked "Incompatible With Secondary Licenses"; to be verified per file).
- Generated from the Jellyfin OpenAPI spec (`make update`; a SwiftPM `GenerateAPI` plugin),
  built on the `Get` HTTP library. `Package.swift` lists iOS 16, macOS 13, tvOS 16,
  watchOS 9 and Swift tools 6.0.
- The README mentions a `JellyfinClient` with `signIn`/`signOut` and a Quick Connect flow.
- Tags up to 3.4.0 were listed (dated autumn 2026), so it is maintained. **To be verified:**
  which Jellyfin server version the current release is generated from, and whether it
  covers 10.11 endpoints (MediaSegments, Trickplay) with the field names the TV app uses.

**Recommendation (proposal):** use the SDK for **DTOs and endpoint paths only**, wrapped by
CleanfinKit's own thin facade and domain types, as `packages/core` does with its generated
DTOs (`packages/core/src/api/generated/jellyfin-openapi.ts` is internal; the public API
exposes domain types). Reasons: it saves writing hundreds of `Codable` types, the facade
keeps the app independent of SDK churn, and swapping to hand-written requests for a single
endpoint stays possible. Reject the SDK in M0 if it does not cover 10.11, pulls in
problematic dependencies, or its generated types make `PlaybackInfo`/`DeviceProfile`
awkward; the fallback is a hand-written client for the ~30 endpoints the TV app uses
(listed in section 4) with DTOs generated by Apple's `swift-openapi-generator` or written
by hand.

## 3. Playback on Apple platforms

**Behavioural reference:** the web client builds a device profile from the device's
capabilities (`buildDeviceProfile` in `packages/core/src/playback/device-profile.ts`),
asks the server for a plan (`getPlaybackInfo` in
`packages/core/src/playback/playback-info.ts`), and walks fallback stages on failure
(`STAGE_OPTIONS` and `nextFallbackStage` in `packages/core/src/player/controller.ts`). The
Apple app should do the same; only the capabilities differ.

### 3.1 What AVPlayer plays directly (assumptions, validate on device)

Everything in this subsection is an **assumption (validate)**. Probe at runtime where an
API exists (`AVURLAsset.isPlayable`, `AVPlayer.availableHDRModes`/`AVPlayer.eligibleForHDRPlayback`,
`VTIsHardwareDecodeSupported`) instead of hard-coding.

| Kind      | Direct play (expected)                                                                                  | Server must remux/transcode                                                 |
| --------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Container | MP4, M4V, MOV; HLS (MPEG-TS and fMP4 segments)                                                          | MKV, WebM, AVI, MPEG-TS as a progressive file (remux to HLS fMP4)           |
| Video     | H.264; HEVC Main/Main 10 (in MP4 the `hvc1` sample entry; `hev1` may be refused)                        | VP9, MPEG-2, VC-1; AV1 unless hardware decode is present                    |
| AV1       | Only with hardware decode (reported for A17 Pro/M3 and later); probe with `VTIsHardwareDecodeSupported` | Older Apple TVs (A12, A15): transcode                                       |
| Audio     | AAC, MP3, ALAC, FLAC (in MP4), AC-3, E-AC-3 incl. Atmos (JOC)                                           | DTS, DTS-HD, TrueHD, Vorbis; Opus to be verified                            |
| HDR       | HDR10, HLG, Dolby Vision profiles 5 and 8.x in MP4/HLS fMP4 (when the TV/display can show it)           | Dolby Vision in MKV → remux to fMP4 (the TV app's default strategy `remux`) |

Notes:

- **MKV** is the common case for home libraries; expect most files to be **remuxed** (video
  and audio copied, repackaged as HLS fMP4) rather than direct-played. Remux is cheap on
  the server; transcoding is not. The device profile must allow HEVC and E-AC-3 to be
  copied into fMP4 so a 4K HDR MKV becomes a remux, not a transcode. The web profile
  already does this: `hlsProfile` and `transcodingProfiles` in
  `packages/core/src/playback/device-profile.ts` (fMP4 first, HEVC copyable,
  `transcodeAudioCodecs` puts AC-3/E-AC-3 first when the device passes them through).
- **DTS / TrueHD:** not decodable by AVPlayer; the server transcodes the audio (to E-AC-3
  or AAC) and copies the video. Prefer a playable audio track when the item has one; the
  web ranking does exactly that (`selectAudioStream` in
  `packages/core/src/playback/tracks.ts` with `capabilities`).
- **Dolby Atmos:** delivered as E-AC-3 JOC; the Apple TV passes it on to the receiver/TV
  when the output supports it. TrueHD Atmos is lost (transcoded). Assumption (validate).
- **Dolby Vision:** the server tags copied DV video in fMP4 as `dvh1` when the HLS profile
  lists the `DOVI*` range types for `mp4` (`packages/core/README.md`, "Dolby Vision in
  containers outside `dolbyVision.containers`"). Profile 7 (dual layer) is never listed.
  Match Frame Rate / Match Dynamic Range are system settings on tvOS; set
  `AVDisplayCriteria` via `AVPlayerViewController.appliesPreferredDisplayCriteriaAutomatically`
  (assumption: on by default with `AVPlayerViewController`; validate).
- **HLS from Jellyfin:** Jellyfin's HLS playlists span the whole item, so seeks are native
  (`seekModeOf` in `packages/core/src/player/controller.ts`). Use fMP4 segments
  (`hlsSegmentContainer: 'mp4'`), `SegmentLength: 0` (server default), `MinSegments: 1`,
  `BreakOnNonKeyFrames: false` as in `hlsProfile`.
- **Bitrate:** the web default ceiling is 400 Mbit/s (`DEFAULT_MAX_STREAMING_BITRATE`);
  the user setting caps it (presets `BITRATE_PRESETS` in `apps/tv/src/settings/model.ts`).

### 3.2 Device profile for PlaybackInfo (shape)

Build it like `buildDeviceProfile` (`packages/core/src/playback/device-profile.ts`), from an
Apple capability description with the same fields as `MediaCapabilities`
(`packages/platform/src/types.ts`): containers, per-codec video support (profiles, max
size, bit depth, level, HDR formats), audio decoded vs passed through, Dolby Vision
profiles/containers, per-codec channel limits, `canSwitchAudioTracks`.

- `DirectPlayProfiles`: `mp4,m4v,mov` × `h264,hevc` (+ `av1` when hardware decode exists) ×
  the audio codecs above.
- `TranscodingProfiles`: Video HLS **fMP4** first (`Container: mp4`, `Protocol: hls`), then
  HLS TS; video codecs `hevc,h264` (copy HEVC, encode H.264); audio `eac3,ac3,aac` (plus
  `flac,alac` for copy); `MaxAudioChannels` 8 with E-AC-3, else 6. Mirror
  `transcodingProfiles`.
- `CodecProfiles`: level, bit depth, resolution and `VideoRangeType` conditions per codec;
  for HDR use the same range-type logic as `getSupportedVideoRangeTypes`.
- `SubtitleProfiles`: see 3.3.
- Request body as in `getPlaybackInfo`: `SubtitleStreamIndex = -1` unless a subtitle that
  must be burned in is chosen (so the server never burns in a default), explicit
  `AudioStreamIndex` when the user picked one, `StartTimeTicks`, `MediaSourceId`.
- Fallback stages (`STAGE_OPTIONS`): `direct` → `remux` (`EnableDirectPlay: false`) →
  `transcode` (no direct stream, no stream copy). Never fall back into a video transcode
  for network causes (`packages/core/README.md`, "Errors, recovery and fallback").
- URLs carry the token as `ApiKey` only when they point at the server
  (`absoluteUrl` in `packages/core/src/playback/playback-info.ts`); never send `api_key`.
  With AVPlayer, the alternative is an `Authorization` header via
  `AVURLAssetHTTPHeaderFieldsKey` (undocumented option key, assumption: avoid; `ApiKey`
  in the URL works for HLS sub-requests because Jellyfin propagates it in playlists –
  validate).

### 3.3 Subtitles

The web app asks the server for every text subtitle as external WebVTT and renders it
itself; ASS/SSA and image subtitles (PGS, VobSub, DVB) are burned in by the server
(`subtitleProfiles` in `packages/core/src/playback/device-profile.ts`), and the automatic
choice avoids burn-in unless no text equivalent exists (`autoSelectBurnIn`, default off,
`packages/core/src/playback/tracks.ts`).

Options on Apple platforms:

1. **Own renderer (proposal for v1):** same profile as the web (`vtt` External, image/ASS
   Encode). Download the VTT, parse it (port of `parseWebVtt`,
   `packages/core/src/playback/webvtt.ts`) and draw cues in a SwiftUI overlay above the
   video (`AVPlayerViewController.contentOverlayView` on tvOS). Works the same for direct
   play and HLS, follows the app's subtitle style, and switching needs no stream restart.
   Mind the offset rule for restart-mode streams (`subtitleUrlOffsetSeconds` in
   `packages/core/src/player/controller.ts`).
2. **HLS subtitle renditions:** `SubtitleProfile` `Method: Hls` with
   `EnableSubtitlesInManifest: true`; AVPlayer then lists them as legible media options
   and renders them with the system style (respects the system accessibility caption
   settings). Only for HLS streams, not for direct-played files. Assumption (validate):
   Jellyfin's WebVTT segmenting works with AVPlayer.
3. **Embedded `mov_text`/`tx3g`** in direct-played MP4 files: AVPlayer can render them
   natively. Rare in Jellyfin libraries.

Burn-in stays the server fallback for PGS/VobSub/ASS in every option.

### 3.4 Audio track switching

Rules from the web controller (`packages/core/README.md`, "Audio change" and "Direct play
and the audio track"):

- Direct play: switch inside the player (`AVMediaSelectionGroup` for `.audible`) only when
  the target codec is playable; otherwise restart the stream server-side with
  `AudioStreamIndex` (remux) at the current position.
- Remux/transcode (HLS): Jellyfin's HLS contains only the selected audio track, so a switch
  means a new `getPlaybackInfo` and `stopTranscoding` for the old play session.
- Map Jellyfin stream indexes to AVPlayer media options by order and language (the web
  matches `getAudioTracks()` the same way). Assumption (validate): AVPlayer exposes
  embedded MP4 audio tracks in container order.

### 3.5 Resume, progress and stop reporting

Port the reporting rules in `packages/core/README.md` ("Reporting"):

- Start position: explicit, else the saved position unless below 10 s or beyond 90 % of
  the duration (`resumePositionSeconds` in `packages/core/src/player/controller.ts`).
- `reportPlaybackStart` at the first real playback (`playing`), never earlier.
- Before that, server-encoded streams are kept alive with `POST /Sessions/Playing/Ping`
  every `progressIntervalMs` (`pingPlaybackSession` in
  `packages/core/src/playback/reporting.ts`); HLS jobs die after about 60 s otherwise.
- `reportPlaybackProgress` every **10 s** (`progressIntervalMs` default 10000) while
  playing, paused or buffering, and on pause/resume, seeks, track changes and stream
  restarts.
- `reportPlaybackStopped` on end (with the **duration** as position, so the server marks
  the item played), on close, when the app goes to the background, when another item
  starts, and on a final error. Only if start was reported.
- `stopTranscoding(playSessionId)` for every replaced or finished server-encoded stream.
- Stop reports go through a persistent outbox and are retried later
  (`createStopReportOutbox` in `packages/core/src/player/stop-outbox.ts`).
- On tvOS, map app lifecycle (`scenePhase` background) to the controller's
  `suspend()`/`resume()` (stop reported, stream released, restart at the same position).

### 3.6 Player chrome on tvOS (proposal)

Use `AVPlayerViewController` (system transport bar, Siri Remote scrubbing, info panel,
system audio route UI). Cleanfin-specific parts:

- Audio/subtitle menus as `transportBarCustomMenuItems` fed from Jellyfin's track lists
  (labels like `formatTrackLabel` in `packages/core/src/playback/tracks.ts`), because a
  switch may need a server restart the system menus cannot do.
- Skip intro/recap/credits as `contextualActions` (Apple's own pattern for "Skip Intro").
- Next-episode card: evaluate `AVContentProposal` (tvOS "Up Next") against a custom overlay.
  The web countdown runs on **playback time** and pauses with playback (section 4.10);
  `AVContentProposal.automaticAcceptanceInterval` may run on wall-clock time – assumption
  (validate). Keep the web semantics; use a custom overlay if the system one cannot.
- "Still watching?" as a modal over the paused player.

## 4. Behaviour reference (from the TV app)

Port these rules. Where a rule is a workaround for TV browsers it is marked **(web only –
exclude)**.

### 4.1 Server address and connection

- Input normalisation: lowercase scheme/host, default ports dropped, no query/hash/trailing
  slash, a pasted `/web` or `/web/index.html#…` removed (`normalizeServerAddress`,
  `packages/core/src/server/address.ts`).
- Candidates (`getServerAddressCandidates`, same file): with a scheme, as typed, then with
  the Jellyfin default port (8096 http / 8920 https). Without a scheme: LAN-style hosts (IP
  literals, `localhost`, single label, `.local`, `.lan`, `.home`, `.internal`, `.home.arpa`)
  try `http://host:8096`, `http://host`, `https://host:8920`, `https://host`; public names
  try `https://host`, `http://host`, `http://host:8096`, `https://host:8920`. An explicit
  port 8920/443 puts https first.
- Probing (`connectToServer`, `packages/core/src/server/connect.ts`): all candidates in
  parallel against `GET /System/Info/Public` (6 s timeout per probe), the **most preferred
  candidate that answers wins** (awaited in preference order, not the fastest). The URL
  after redirects becomes the canonical address (`fetchServerInfo`).
- Plain http is accepted silently only for local-network hosts (`isLocalNetworkHost`,
  `packages/core/src/server/address.ts`) or when the user typed `http://`; otherwise
  `InsecureServerError` → ask the user, retry with `allowInsecure`. On Apple platforms,
  plain http additionally needs App Transport Security exceptions
  (`NSAllowsArbitraryLoads` or `NSAllowsLocalNetworking`) – decide in M1.
- Errors in order of precedence: insecure, too old (`ServerTooOldError`), not Jellyfin
  (404 on the info path or missing `Id`/`Version`), unreachable.
- Recent addresses: up to 8, most recent first (`MAX_RECENT_ADDRESSES`,
  `packages/core/src/profiles/store.ts`), offered on the server screen
  (`apps/tv/src/screens/onboarding/ServerScreen.tsx`).

### 4.2 Minimum server version

`MIN_SERVER_VERSION = '10.11.0'`; versions compared numerically, pre-releases before their
release (`compareVersions`, `isSupportedServerVersion` in
`packages/core/src/server/version.ts`). Checked at connect time.

### 4.3 Auth and Quick Connect

- Header: `MediaBrowser Client="Cleanfin", Device="…", DeviceId="…", Version="…", Token="…"`,
  every value percent-encoded (`buildAuthorizationHeader`,
  `packages/core/src/http/authorization.ts`; client name in `CLIENT_INFO`,
  `apps/tv/src/bootstrap.ts`). The device id must be stable per installation; Jellyfin
  binds tokens to it (`packages/core/src/device.ts`).
- Login screen (`apps/tv/src/screens/onboarding/LoginScreen.tsx`): load
  `GET /QuickConnect/Enabled` and `GET /Users/Public` in parallel; Quick Connect is the
  default when enabled, with "Sign in with password" as the alternative; without Quick
  Connect the password form is shown directly.
- Password: `POST /Users/AuthenticateByName` (`authenticateByName`,
  `packages/core/src/auth/users.ts`). Error classes: credentials / unreachable / failed
  (`classifySignInError`, `apps/tv/src/screens/onboarding/sign-in.ts`).
- Quick Connect (`packages/core/src/auth/quick-connect.ts`): `POST /QuickConnect/Initiate`
  → show the code → poll `GET /QuickConnect/Connect?secret=` starting at 2 s, ×1.25 per
  poll, max 8 s; transient errors (network, timeout, 5xx, 429) double the interval and keep
  polling; overall lifetime 10 min; then `POST /Users/AuthenticateWithQuickConnect`
  (`waitForQuickConnect`). An expired code is replaced automatically
  (`createQuickConnect`, `apps/tv/src/screens/onboarding/quick-connect.ts`). Polling stops
  while the screen is covered. The secret is never logged or shown.
- QR link (`quickConnectApprovalUrl`, `packages/core/src/auth/quick-connect-link.ts`):
  `{address}/web/#/quickconnect?code=123456`, sub-path installs keep their path, `?code`
  only for servers ≥ 10.9 (`QUICK_CONNECT_CODE_PARAM_SINCE`), no link for loopback hosts.
  Only the address and the code go into the QR code – never the secret or a token.
- Re-sign-in of an expired profile: if Quick Connect is approved by a different user, the
  new token is revoked and the user is told (`LoginScreen.tsx`, `onQuickConnect`).
- Completing a sign-in (`useCompleteSignIn`, `apps/tv/src/screens/onboarding/sign-in.ts`):
  save the profile and make it active; a token it replaces is revoked on the server
  (`POST /Sessions/Logout`, best effort); a local appearance is kept.
- Expired sessions: a 401 marks the profile expired (ids only, persisted:
  `apps/tv/src/screens/profiles/session-expiry.ts`); picking it on "Who's watching?" leads
  to a sign-in for exactly that server and user.
- **(web only – exclude)** the token probe that tells a 401 without CORS headers from a
  network error (`apps/tv/src/session/token-probe.ts`,
  `packages/core/src/auth/session-check.ts`): `URLSession` sees real status codes.

### 4.4 Profiles

- A profile is one user on one server; id `serverId:userId` (`profileId`,
  `packages/core/src/profile.ts`). Fields: server info, user (id, name, primary image tag),
  access token, last used.
- Store (`createProfileStore`, `packages/core/src/profiles/store.ts`): versioned JSON
  (`PROFILE_STORE_VERSION = 1`), profiles most recently used first, active profile id,
  recent addresses. Invalid entries are dropped and the raw data backed up first; data from
  a newer version is never overwritten. On Apple platforms: tokens in the Keychain, keyed by
  profile id; the rest in a file or `UserDefaults`.
- Start screen (`decideStartScreen`, `apps/tv/src/session/start-screen.ts`): no profiles →
  onboarding; otherwise always "Who's watching?", even if a profile was active last time.
  Root changes: selected/switched → home; active profile removed → profiles; last profile
  gone → onboarding (`rootScreenForChange`).
- Appearance (`ProfileAppearance`, `PROFILE_COLORS`) is not in v1; v1 shows the server's
  user image, else a neutral gradient from the name.

### 4.5 Home

Rows, in this order (`apps/tv/src/screens/home/HomeScreen.tsx`, the `sources` list around
line 140), with queries in `apps/tv/src/data/queries.ts` (`ROW_LIMIT`):

| Row                                                 | Query                                                                                                             | Limit | Tile      |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ----- | --------- |
| Continue Watching                                   | `GET /UserItems/Resume`, `mediaTypes=Video` (`getResumeItems`, `packages/core/src/library/queries.ts`)            | 24    | landscape |
| Next Up                                             | `GET /Shows/NextUp`, `enableResumable=false`, `enableRewatching=false`, `disableFirstEpisode=false` (`getNextUp`) | 24    | landscape |
| My List                                             | `GET /Items` `isFavorite=true`, types Movie+Series, fields Overview+Genres (`useFavorites`)                       | 40    | poster    |
| New in &lt;library&gt; (per movies/tvshows library) | `GET /Items/Latest?parentId=`, `groupItems=true`; movie libraries restricted to `Movie` (`latestQueryOptions`)    | 20    | poster    |
| Collections                                         | `GET /Items` `BoxSet`, sorted `DateCreated` desc then `SortName` (`useCollections`)                               | 20    | poster    |

- Libraries come from `GET /UserViews` (`getLibraries`) in the user's order; only
  `movies`/`tvshows` libraries get a "New in" row (`latestLibraries`,
  `apps/tv/src/screens/home/rows.ts`).
- Empty rows and failed rows without data are hidden; overall state content / loading /
  error / empty (`buildHomeRows`, `homeState`, same file).
- OK on a tile (`cardAction`): Continue Watching and Next Up **start playback**; an episode
  elsewhere opens its show; everything else opens details.
- Hero for the focused tile (`heroFromItem`, `apps/tv/src/screens/home/hero.ts`): show logo
  or title, meta (`S2 · E4 Title` / year · runtime), rating then 4K/HDR/Atmos badges,
  overview, backdrop.
- Freshness: data is fresh for 5 min (`QUERY_DEFAULTS`, `apps/tv/src/session/query.ts`);
  after playback the home rows, the item and its show are invalidated
  (`invalidateAfterPlayback`, `apps/tv/src/data/refresh.ts`); a screen that comes back on
  top refetches data older than 10 s (`RETURN_REFRESH_MIN_AGE_MS`).

### 4.6 Details

- `GET /Items/{id}` returns all fields (`getItem`, `packages/core/src/library/queries.ts`);
  show the list item as placeholder until details arrive (`useItemDetails`,
  `apps/tv/src/data/queries.ts`).
- Movie actions (labels in `apps/tv/src/i18n/en.ts`, namespace `details`): Play / Resume
  (with "Play from Beginning"), Trailer (`GET /Items/{id}/LocalTrailers`), My List
  (favourite), Mark as Watched; cast & crew; "More Like This" (`GET /Items/{id}/Similar`,
  16); file info.
- Shows: main button plays the episode from `getNextEpisode`
  (`packages/core/src/library/queries.ts`): in-progress episode → next up → first episode
  of the first regular season. Initial season and focused episode: `initialSeasonId`,
  `initialEpisodeIndex`; button label `seriesMainAction` (`apps/tv/src/screens/detail/series.ts`).
- Collections: items sorted by year (`getCollectionItems`).
- Favourite/played toggles write server state (`setFavorite`, `setPlayed`); avoid them on
  the shared demo server.
- **(web only – exclude)** the shared-element backdrop flight geometry
  (`apps/tv/src/screens/detail/navigation.ts`) and theme music; use SwiftUI transitions.

### 4.7 Libraries

Model in `apps/tv/src/screens/library/model.ts`:

- Movies (`Movie`) and TV Shows (`Series`) across all libraries, `recursive=true`
  (`LIBRARY_ITEM_TYPES`).
- Sort fields (`sortFields`): title, date added, release date, rating, runtime (movies only);
  default direction per field (`DEFAULT_DIRECTION`); choosing the current field flips it
  (`selectSort`). Default: title ascending.
- Server sort keys (`SORT_KEYS`) plus tie-breakers `SortName`, `DateCreated` ascending so
  paging is stable (`libraryQuery`).
- Filters: genre (`GET /Genres`), decade (from `GET /Years`, `decadesOf`), unwatched
  (`isPlayed=false`), My List (`isFavorite=true`). Filters are persisted per profile
  (`apps/tv/src/screens/library/persistence.ts`).
- Paging: pages are separate requests by position; if the total changes between pages, the
  other pages are refetched (`apps/tv/src/screens/library/paging.ts`, header comment).

### 4.8 Search

`apps/tv/src/screens/search/`:

- One request per group – movies, shows, episodes, collections – in parallel, 20 each
  (`runSearch` in `data.ts`, `GROUP_LIMIT` in `results.ts`); a failing group is left out.
- One character → `nameStartsWith`; two or more → `searchTerm` (`searchRequest`).
- Ranking within and across groups (`matchScore`, `buildGroups`): exact 100, prefix 80,
  word prefix 60, contains 40; episodes and collections get a small penalty.
- Debounce 250 ms (`SEARCH_DEBOUNCE_MS`, `controller.ts`); before typing, "Recently added"
  suggestions (20, `SUGGESTIONS_LIMIT`); recent searches per profile, up to 8
  (`MAX_RECENT`, `recent.ts`).
- On tvOS use the system search keyboard (`.searchable` / `UISearchController`) instead of
  the web's own keyboard **(web only – exclude** `packages/ui/src/keyboard/`**)**.

### 4.9 Images

- URL builders with fallbacks (`packages/core/src/images/urls.ts`, `getItemImageUrl`,
  `resolveItemImage`): Primary own → parent → series; Thumb own → episode still → series
  thumb → own backdrop → series backdrop; Backdrop own → series; Logo own → series.
- Tile rules (`apps/tv/src/data/images.ts`): an episode on a poster tile shows its show's
  poster (`posterImage`); landscape tiles use Thumb else backdrop and know whether the art
  already carries the title (`landscapeImage`, `isThumb`), so no logo is drawn on top.
- Request images at the displayed size (times the focus scale) with `fillWidth`/
  `fillHeight` or `maxWidth`, quality 85 tiles, 70 backdrops, 90 logos (`IMAGE_SIZE`,
  `IMAGE_QUALITY`). On Apple platforms multiply by the screen scale; sizes in points do
  not transfer one to one.
- BlurHash placeholders come with the item (`getItemBlurHash`).

### 4.10 Player

All in `packages/core/src/player/controller.ts` unless noted; the full contract is in
`packages/core/README.md`, section "Player".

- **Track defaults** (`selectDefaultTracks`, `packages/core/src/playback/tracks.ts`):
  preferred audio language, ranked by playability on the device; subtitle modes
  `off` / `always` / `forcedOnly` / `foreignAudio`; the app maps its setting `on` to
  `always` (`apps/tv/src/player/settings.ts`, `playerSettingsFrom`); a missing subtitle
  language means the UI language.
- **Stream fallback**: `direct` → `remux` → `transcode` (`STAGE_OPTIONS`,
  `nextFallbackStage`); network errors and stalls reload the same stage up to 3 times with
  backoff 0 s, 2 s, 4 s … max 15 s (`MAX_BACKOFF_MS`), budget refilled after 30 s of
  playback (`RECOVERY_RESET_SECONDS`). Watchdogs: load 30 s (60 s for server-encoded
  streams), start 20 s, stall 30 s.
- **Seek target kept until playback really arrives**: while a native seek is pending, the
  shown position stays at the target; positions that look like the old position are
  ignored (`isStaleSeekPosition`, `SEEK_SNAP_SECONDS = 5`, safety valve `SEEK_ACCEPT_MS =
15_000`). Partly a TV-pipeline workaround; AVPlayer's `seek(to:completionHandler:)` is
  more reliable, but keep the rule "UI shows the target until the seek completed".
- **Rebuffer** (`rebufferTargetSeconds` in `packages/core/src/player/types.ts`, buffer-hold
  constants `HOLD_*` in the controller): after a stall, optionally hold until N s are
  buffered. Off by default and an advanced setting → **not in v1**; on Apple, AVPlayer's
  `automaticallyWaitsToMinimizeStalling` covers the default case.
- **Progress reporting**: see 3.5 (10 s cadence, ping before start, stop outbox).
- **Segment skip** (`createSkipOfferTracker`, `packages/core/src/playback/segments.ts`):
  segments from `GET /MediaSegments/{itemId}`; offer for Intro, Recap, Preview, Commercial,
  Outro; ignore segments shorter than 3 s or with less than 2 s left; the button shows for
  **8 s of playback time** or until the segment ends; not offered again after skip/dismiss/
  timeout unless the position jumps back before the segment end. The button takes focus
  only when playback ran into the segment from its start (`shouldFocusSkip`,
  `apps/tv/src/player/skip.ts`).
- **Next-up card** (`nextUpStartSeconds`, `createNextUpCardTracker`,
  `packages/core/src/playback/next-up.ts`): appears at the start of the last Outro segment
  (ignored if it starts before 50 % of the runtime), else **30 s before the end**. The
  countdown is **10 s of continuous playback time** (pausing pauses it; a jump > 3 s
  restarts it); at zero the next episode starts. No countdown when autoplay is off or the
  still-watching question is due. "Play Now" starts it; **"Watch Credits"** dismisses the
  card (`dismissNextUp`): playback continues and the card does not come back at the end.
  While a panel covers the card the countdown is held (`holdNextUp`). Next episode:
  `GET /Shows/{seriesId}/Episodes?startItemId=…` → `pickNextEpisode` (crosses seasons,
  specials only where listed inline).
- **Still watching?** (`shouldAskStillWatching`): after **N** episodes started
  automatically in a row without user input (setting, default 3, options 0/2/3/4, 0 = never;
  `STILL_WATCHING_OPTIONS`, `apps/tv/src/settings/model.ts`), the next auto-start is replaced
  by the prompt. Any user command resets the counter (`notifyUserActivity`,
  `confirmStillWatching`).
- **Ended**: the finished item's stop carries the duration (marked played); autoplay starts
  the next episode unless dismissed or the question is due.
- **Pause idle**: after **30 s** paused without input the controls hide and the still frame
  dims (`PAUSE_IDLE_MS`, `apps/tv/src/player/osd.ts`). On tvOS the system screensaver also
  applies; keep the dim as OLED care.
- **(web only – exclude)** HTML `<video>`/hls.js adapter details
  (`apps/tv/src/player/html-video-backend.ts`, `hls-engine.ts`), the paused-before-ended
  quirk (`END_PAUSE_WINDOW_SECONDS`), own scrubbing model with key-repeat steps
  (`packages/core/src/player/scrubber.ts`; the Siri Remote and AVPlayerViewController
  scrub natively), Magic Remote pointer handling, webOS Back handling.

### 4.11 Settings (v1 subset)

From `apps/tv/src/settings/model.ts` (`DEFAULT_SETTINGS`):

| Setting                                                                                                  | Default                               | v1                                     |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------- | -------------------------------------- |
| UI language                                                                                              | `auto` (system), en / de              | yes (follow system; optional override) |
| Audio language                                                                                           | `null` = original/default             | yes                                    |
| Subtitle language                                                                                        | `null` = UI language                  | yes                                    |
| Subtitle mode                                                                                            | `forcedOnly` (off / on / forced only) | yes                                    |
| Subtitle style                                                                                           | medium, white, shadow, low            | proposal: only if own renderer (3.3)   |
| Autoplay next episode                                                                                    | on                                    | yes                                    |
| Still watching?                                                                                          | 3 (0/2/3/4)                           | yes                                    |
| Max bitrate                                                                                              | automatic (presets 120 … 4 Mbit/s)    | yes                                    |
| Reduce motion                                                                                            | system                                | follow the system setting              |
| Theme music                                                                                              | off                                   | no (later)                             |
| Navigation sounds                                                                                        | on                                    | no (decision)                          |
| Advanced (DV in MKV, codec overrides, passthrough, burn-in auto, stats overlay, rebuffer, sound backend) | see file                              | no (decision)                          |

Settings are stored versioned with migrations (`SETTINGS_VERSION`, `SETTINGS_MIGRATIONS`):
unreadable data becomes defaults, data from a newer version is read but not written.

### 4.12 Internationalisation

English and German (`LOCALES`, `FALLBACK_LOCALE = 'en'` in
`apps/tv/src/i18n/translator.ts`); English dictionary `apps/tv/src/i18n/en.ts` is the
source of keys, German in `apps/tv/src/i18n/de.ts`; plurals use CLDR categories
(`apps/tv/src/i18n/types.ts`). On Apple platforms use a String Catalog (`.xcstrings`) with
the same texts; texts are short ("read from 3 m away", header of `en.ts`).

### 4.13 Endpoints used (checklist for the SDK decision)

`/System/Info/Public`, `/QuickConnect/Enabled`, `/QuickConnect/Initiate`,
`/QuickConnect/Connect`, `/Users/AuthenticateWithQuickConnect`, `/Users/Public`,
`/Users/AuthenticateByName`, `/Users/Me`, `/Sessions/Logout`, `/UserViews`,
`/UserItems/Resume`, `/Shows/NextUp`, `/Items/Latest`, `/Items`, `/Items/{id}`,
`/Items/{id}/Similar`, `/Items/{id}/LocalTrailers`, `/Shows/{id}/Seasons`,
`/Shows/{id}/Episodes`, `/Genres`, `/Years`, `/UserFavoriteItems/{id}`,
`/UserPlayedItems/{id}` (`packages/core/src/library/user-data.ts`), `/Items/{id}/PlaybackInfo`,
`/Sessions/Playing`, `/Sessions/Playing/Progress`, `/Sessions/Playing/Stopped`,
`/Sessions/Playing/Ping`, `/Videos/ActiveEncodings` (stop transcoding),
`/MediaSegments/{id}`, image endpoints, subtitle stream URLs from PlaybackInfo.

## 5. Not in v1, and later

**Deliberately not in v1 (decision):** navigation sounds; profile customisation (name,
colour, avatar choice); advanced settings (codec overrides, Dolby Vision in MKV strategy,
passthrough switch, automatic burn-in, rebuffer target, sound backend, playback stats
overlay); theme music.

**Later:**

- iPhone/iPad app, then Mac app (shared CleanfinKit; platform navigation and player chrome).
- Top Shelf extension on tvOS (Continue Watching / Next Up).
- Trickplay thumbnails while scrubbing (`packages/core/src/playback/trickplay.ts`).
- Per-playback quality switch in the player (`apps/tv/src/player/quality.ts`).
- A second playback engine (VLC/mpv) behind `PlaybackEngine` for formats the server should
  not have to touch.
- Picture in Picture (iOS/iPadOS/macOS), AirPlay, Now Playing info / remote commands.
- Offline downloads (iOS).
- CI on macOS runners and `apple-v*` releases (section 8).

## 6. Design language

Goal: calm, minimal, premium, Apple-TV-like. On Apple platforms this mostly means: use the
system's components and focus behaviour, and keep Cleanfin's restraint in colour and copy.

- **Brand:** `assets/brand/` and `assets/brand/BRAND.md` – the fin mark, icon tile gradient
  `#2A2A2D` → `#0B0B0C`, silver mark gradient, wordmark (Inter SemiBold, outlined). tvOS
  app icons are layered (back / middle / front) for the parallax effect: put the tile
  gradient on the back layer and the mark on the front layer; respect the clear-space and
  minimum-size rules in `BRAND.md`. Assumption (validate): current Xcode creates tvOS
  icon image stacks in the asset catalog; check the required sizes there.
- **Colour** (`packages/ui/src/styles/tokens.css`): true black background, white text at
  graded opacity (primary 96 %, secondary 64 %, tertiary 42 %), surfaces as white at 6 /
  12 / 22 %, hairline 14 %, scrim 82 % black, **no accent colour**. On tvOS keep a dark
  appearance and let focused system controls use their own white highlight.
- **Type** (same file, `--cf-type-*`): roles display, title1–3, headline, body, callout,
  caption, tight negative tracking on large sizes. Map them to Dynamic Type text styles
  (`.largeTitle`, `.title`, `.headline`, `.body`, `.callout`, `.caption`) with the system
  font (SF Pro); do not copy the px sizes, they are for a 1920×1080 web stage.
- **Radii:** small and consistent (`--cf-radius-*`); on tvOS prefer the system card/button
  styles (`.card`, `.borderless` with `hoverEffect`) which bring their own corner and
  lift.
- **Motion** (`--cf-duration-*`, `--cf-easing-*`): short fades (250 ms), screen transitions
  (350 ms), a focus scale of about 1.06 – on tvOS the focus engine's lift and parallax
  replace this; honour Reduce Motion (`accessibilityReduceMotion`), as the web app does
  with `data-cf-motion="reduced"`.
- **Tiles:** posters 2:3, landscape tiles 16:9 (`--cf-tile-*`); use these aspect ratios,
  not the px sizes. Rows: one title, horizontal scrolling, generous spacing.
- **tvOS specifics:** the focus engine and `@FocusState`/`focusSection()` instead of the
  web's spatial navigation (`packages/focus/` is **web only – exclude**); Siri Remote
  (click pad, swipe, Menu/Back, Play/Pause) handled by the system; the system's safe area
  insets instead of `--cf-safe-area-x/y` (overscan values for TVs); the system player UI
  (section 3.6); Top Shelf optional and later.
- Screenshots of the TV app for reference: `docs/screenshots/` and
  `packages/ui/preview/screenshots/`.

## 7. Milestones (tvOS v1)

Every milestone ends with: unit tests green (`swift test` / `xcodebuild test`), a build for
the tvOS simulator, a short manual check against the demo server, and an independent
review pass. Use the public demo server `https://demo.jellyfin.org/stable` (user `demo`,
empty password); never sign out there and avoid writing play state where possible
(mark-as-watched, favourites). For playback checks that need to report progress, prefer an
own server if one is available.

| #   | Scope                                                                                                                                                                  | Done when                                                                                                                                                                                                                       | Verify in the simulator                                                                                        | Verify on a device                                   |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| M0  | Xcode project, tvOS target, `CleanfinKit` package with a test target, xcconfig signing setup, SDK spike (2.5), lint/format optional, CI workflow drafted (not enabled) | Empty app launches; `swift test` and `xcodebuild test` pass; no team id in git; SDK decision recorded in this file                                                                                                              | App shows a placeholder screen                                                                                 | Runs on an Apple TV via Xcode with the local team id |
| M1  | Server screen, connect order, insecure prompt, login (Quick Connect with QR, password), profile store with Keychain, "Who's watching?", expired-session flow           | Unit tests port the address/candidate, version, Quick Connect polling and profile-store cases from `packages/core/src/server/server.test.ts`, `packages/core/src/auth/auth.test.ts`, `packages/core/src/profiles/store.test.ts` | Connect to the demo server by `demo.jellyfin.org/stable`, sign in by password; restart shows "Who's watching?" | Quick Connect approved from a phone via the QR code  |
| M2  | Home rows and hero, details for movie/show/episode/collection, images with BlurHash, refresh after return                                                              | Row order and queries as in 4.5; show page opens on the right season/episode                                                                                                                                                    | Home shows the demo library; details open from every row                                                       | Scrolling smooth, focus behaviour natural            |
| M3  | Player: device profile, PlaybackInfo, AVPlayer engine, fallback stages, resume, reporting, audio/subtitle selection                                                    | MP4/H.264 direct-plays, MKV remuxes, DTS audio is transcoded, subtitles show, progress appears on the server                                                                                                                    | Play a demo movie; switch audio/subtitles                                                                      | 4K HDR / Dolby Vision / Atmos file on an own server  |
| M4  | Libraries (sort, filter, paging) and search                                                                                                                            | Sorting/filter rules as in 4.7, search groups and ranking as in 4.8                                                                                                                                                             | Browse and search the demo library                                                                             | Siri Remote text input and dictation                 |
| M5  | Skip intro, next-up card with countdown and "Watch Credits", still watching?                                                                                           | Tracker tests ported from `packages/core/src/playback/segments.test.ts` and `packages/core/src/playback/next-up.test.ts`                                                                                                        | Episode with segments (if the demo has them) or mocked segments                                                | A real series with intro/outro segments              |
| M6  | Polish, German localisation, app icon/top-level branding, settings screen (v1 subset), accessibility, TestFlight                                                       | All v1 features; English and German complete; TestFlight build installed by a tester                                                                                                                                            | Full walkthrough in both languages                                                                             | TestFlight install on a friend's Apple TV            |

## 8. Tooling

Placeholders: `<Project>` (e.g. `Cleanfin.xcodeproj`), `<Scheme>` (e.g. `Cleanfin tvOS`),
`<Device>` (a simulator name from `xcrun simctl list devices available`).

```sh
# Shared package, fast, no simulator (host macOS)
swift test --package-path apple/CleanfinKit

# Build and test the tvOS app in the simulator
xcodebuild -project apple/<Project> -scheme "<Scheme>" \
  -destination 'platform=tvOS Simulator,name=<Device>' build
xcodebuild -project apple/<Project> -scheme "<Scheme>" \
  -destination 'platform=tvOS Simulator,name=<Device>' test

# Without signing (CI or a machine without the team id)
xcodebuild ... CODE_SIGNING_ALLOWED=NO build
```

- **Formatting/linting (optional suggestion):** SwiftFormat and/or SwiftLint, run from the
  command line or a build-tool plugin; commit their configs under `apple/`. Not part of
  `pnpm lint`.
- **Repository wiring (done):** Prettier formats only Markdown under `apple/`
  (`.prettierignore`), ESLint ignores `apple/**` (`eslint.config.js`), the CSS check skips
  `apple/` (`packages/ui/scripts/check-css.mjs`, `SKIP_ROOT_DIRS`), and the root
  `.gitignore` ignores `DerivedData/`, `xcuserdata/`, `*.xcuserstate`, `.build/`,
  `.swiftpm/` and `*.local.xcconfig` under `apple/`. `pnpm lint`, `pnpm format:check` and
  the TV CI are unaffected by Swift files.
- **Secrets:** the team id goes into `apple/Config/Signing.local.xcconfig`
  (`DEVELOPMENT_TEAM = …`), included from `Base.xcconfig` with `#include?` so a missing
  file is not an error; commit only `Signing.example.xcconfig`. No server addresses,
  tokens or passwords in the repo, tests use fakes; the demo server credentials are public.
  Keep `xcuserdata` out of git.
- **Bundle identifier:** set in `Base.xcconfig` as a variable (`PRODUCT_BUNDLE_IDENTIFIER`),
  value open (section 10).
- **Planned CI (documented, not created):** `.github/workflows/apple.yml` on a macOS
  runner, triggered on push/PR with `paths: ['apple/**']`; steps: select Xcode,
  `swift test --package-path apple/CleanfinKit`, `xcodebuild … CODE_SIGNING_ALLOWED=NO build
test` for the tvOS simulator. The existing `ci.yml` stays as is.
- **Planned releases:** tags `apple-v*` (e.g. `apple-v0.1.0`) for Apple builds; the TV app
  keeps `v*`. The release workflow must not react to `apple-v*` (today it listens to `v*`,
  which does not match `apple-v…`; verify the glob before the first Apple tag).
  TestFlight uploads stay manual (Xcode Organizer) until signing secrets for CI are decided.

## 9. Licence

- All code under `apple/` is **GPL-3.0-only** like the rest of the repository (`LICENSE`).
- `apple/LICENSE-APP-STORE.md` adds a GPLv3 section 7 **additional permission** for
  conveying the contents of `apple/` through the App Store and TestFlight. Contributions to
  `apple/` are accepted under GPL-3.0-only with this permission (`CONTRIBUTING.md`).
- Third-party Swift packages must be compatible (GPL-3.0, MPL-2.0, MIT, BSD, Apache-2.0 are
  fine for GPL-3.0); list them in the app's acknowledgements.
- The permission is not legal advice; have it reviewed before the first App Store
  submission (TestFlight external testing also goes through Apple review).

## 10. Open decisions

Decide in the planning step of the local session (and record the answers here):

1. Bundle identifier (and App Group / Keychain access group if Top Shelf comes later).
2. Team id handling (local xcconfig as proposed) and who owns signing.
3. Minimum OS versions (proposal in section 1).
4. App Store / TestFlight name ("Cleanfin" availability) and the subtitle line.
5. Jellyfin Swift SDK vs hand-written client (section 2.5).
6. Plain Xcode project vs XcodeGen/Tuist.
7. Subtitle approach for v1 (own renderer vs HLS renditions, section 3.3).
8. Next-up UI: `AVContentProposal` vs custom overlay (section 3.6).
9. App Transport Security policy for plain-http LAN servers (section 4.1).
10. Device id storage (Keychain vs `UserDefaults`) and device name source.

## 11. How to start

To the local session on the Mac: read this file and `apple/README.md`, then
`packages/core/README.md` (the most complete description of the shared behaviour). Start
with a planning conversation with the owner: go through section 10 with clarifying
questions, confirm the milestone scope of M0 and M1, and only then build. Implement with
sub-agents and run an independent review pass on every milestone. Chat with the owner in
German; everything in the repository (code, comments, docs, commit messages) is English.
Do not put model names or session links into repository artefacts, never commit
credentials or the team id, and test against `https://demo.jellyfin.org/stable` (user
`demo`, empty password) without signing out there and without writing play state where it
can be avoided. Before committing, run the repository gates (`pnpm lint`, `pnpm
format:check`) to confirm the Apple files do not affect the TV app, plus the Swift tests.
