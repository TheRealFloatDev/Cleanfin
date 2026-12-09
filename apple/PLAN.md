# Cleanfin for Apple platforms – plan

Status: **planned**. Nothing under `apple/` is built yet. This document is the handover for
whoever starts the native apps; it is meant to be enough to begin milestone M0 without any
other context.

Conventions used below:

- **Decision** – settled by the project owner; do not reopen without the owner.
- **Proposal** – a recommendation; confirm or change it in the planning step.
- **Assumption (verify in M0/M1)** – could not be verified while writing this plan; check
  it on a device or in Apple's documentation in the named milestone before relying on it.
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

**Proposal: minimum OS versions – assumption (verify in M0).** Apple aligned the version
numbers of its platforms to the year in 2025, so "26" is the 2025 release. This plan was
written in December 2026, when a newer major OS and SDK (presumably 27) is current, so 26
is one release back.

| Platform     | Proposed minimum | Trade-off                                                                                                                                                                                   |
| ------------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| tvOS         | 26               | Newer SwiftUI/AVKit APIs without `#available` branches vs reach: users who stay on an older tvOS, or Apple TV models that cannot install 26, are dropped. Check in M0 which models that is. |
| iOS / iPadOS | 26               | Same feature level as tvOS keeps shared code simple; drops devices that cannot install 26 (check the list in M0).                                                                           |
| macOS        | 26               | Same reason; the Mac app comes last, so revisit then.                                                                                                                                       |

The audience is small (TestFlight friends), which favours a recent minimum. If a tester's
device cannot update, lower the minimum by one major release. SwiftUI's `@Observable`
(tvOS/iOS 17, macOS 14) is the hard floor for the architecture below.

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

| Module            | Contents                                                                                          | Web counterpart                                                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| API access        | HTTP client, `Authorization` header, errors (401 → session expired)                               | `packages/core/src/http/client.ts`, `packages/core/src/http/authorization.ts`                                                         |
| Server            | address normalisation and candidates, parallel probing, version check                             | `packages/core/src/server/address.ts`, `packages/core/src/server/connect.ts`                                                          |
| Auth              | password sign-in, public users, Quick Connect polling, approval link, logout                      | `packages/core/src/auth/`                                                                                                             |
| Profile store     | profiles (server + user + token), active profile, recent addresses; storage per 2.3               | `packages/core/src/profiles/store.ts`, `packages/core/src/profile.ts`                                                                 |
| Settings          | the v1 subset of the settings model with defaults, tolerant parsing, versioning                   | `apps/tv/src/settings/model.ts`                                                                                                       |
| Library           | domain types (`MediaItem`, `MediaSource`, `MediaStream`, `UserData` …), queries, favourite/played | `packages/core/src/library/`                                                                                                          |
| Images            | image URL builders with fallback chains, BlurHash                                                 | `packages/core/src/images/urls.ts`                                                                                                    |
| Playback decision | capabilities → device profile, PlaybackInfo → plan, fallback stages, track selection              | `packages/core/src/playback/device-profile.ts`, `packages/core/src/playback/playback-info.ts`, `packages/core/src/playback/tracks.ts` |
| Reporting         | start/progress/stopped, ping, stop transcoding, persistent stop outbox                            | `packages/core/src/playback/reporting.ts`, `packages/core/src/player/stop-outbox.ts`                                                  |
| Media segments    | segments, skip-offer tracker                                                                      | `packages/core/src/playback/segments.ts`                                                                                              |
| Next up           | next episode, card timing, countdown tracker, still-watching rule                                 | `packages/core/src/playback/next-up.ts`                                                                                               |
| Player controller | the state machine that drives a `PlaybackEngine` (see 2.5)                                        | `packages/core/src/player/controller.ts`                                                                                              |

Use Swift concurrency (`async`/`await`, cancellation via `Task`), `@Observable` models for
state the UI reads, value types for domain data, and dependency injection for clock,
network and storage so the logic is testable (the web controller takes a `PlayerClock`
and fakes for the same reason: `packages/core/src/testing/player-fakes.ts`).

**Swift 6 language mode** (proposal): app targets use default `@MainActor` isolation;
CleanfinKit stays nonisolated with `Sendable` value types and actors where state is shared.
AVFoundation types (`AVPlayer`, `AVPlayerItem`) are not `Sendable`: keep the AVPlayer
engine and the player controller on `@MainActor` and pass only plain values across
isolation boundaries. Expect some friction with KVO/notification observers in strict
concurrency; solve it in M3, not by turning checking off globally.

### 2.3 Apple storage

**Assumption (verify in M0 against Apple's documentation):** on tvOS an app has no
guaranteed persistent file storage. Only `UserDefaults` (reported limit about 500 KB per
app – verify) and the Keychain persist; Caches and Application Support can be purged by the
system when space runs low. Therefore, on tvOS:

| Data                           | TV app key (reference)                                                                                                                     | Apple storage                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| Profile store (without tokens) | `cleanfin.profiles` (`PROFILE_STORE_KEY`, `packages/core/src/profiles/store.ts`)                                                           | `UserDefaults`, versioned JSON blob                   |
| Access tokens                  | inside the profile                                                                                                                         | Keychain, one item per profile id                     |
| Device id                      | `deviceId` (`DEVICE_ID_KEY`, `packages/platform/src/device.ts`)                                                                            | Keychain (tokens are bound to it, see 4.3)            |
| Settings                       | `cleanfin.settings` (`SETTINGS_STORAGE_KEY`, `apps/tv/src/settings/model.ts`)                                                              | `UserDefaults`, versioned JSON blob                   |
| Stop-report outbox             | `cleanfin.player.pendingStops` (`DEFAULT_KEY`, `packages/core/src/player/stop-outbox.ts`), per profile in `apps/tv/src/player/services.ts` | `UserDefaults`, capped (20 entries, 3 days as on web) |
| Library filters per profile    | `cleanfin.library.<profileId>` (`libraryStorageKey`, `apps/tv/src/screens/library/persistence.ts`)                                         | `UserDefaults`                                        |
| Recent searches per profile    | `cleanfin.search.recent.<profileId>` (`recentKey`, `apps/tv/src/screens/search/recent.ts`)                                                 | `UserDefaults`                                        |
| Expired-profile marks          | `profiles.expired` (`EXPIRED_PROFILES_KEY`, `apps/tv/src/screens/profiles/session-expiry.ts`)                                              | `UserDefaults`                                        |
| Image cache, `URLCache`        | –                                                                                                                                          | Caches (purgeable; losing it only costs bandwidth)    |

Rules: small versioned blobs with a size budget (proposal: well under 100 KB in total,
checked by a unit test that fills the stores to their caps); nothing in Documents or
Application Support on tvOS; per-profile keys are removed when the profile is removed (the
web app registers them with `registerProfileKey`). On iOS/macOS the same layout works;
files may be used there later if a store outgrows `UserDefaults`.

### 2.4 Shared SwiftUI vs platform-specific

- **Shared (CleanfinUI):** artwork view with BlurHash placeholder, poster and landscape
  tiles, progress bar, row (rail) and grid containers, design tokens (colours, type roles,
  radii, motion), localised strings.
- **Per platform:** navigation structure, layout metrics, focus handling, player chrome.
- **tvOS navigation (proposal, mirrors the TV app):** a top tab bar with Home, Movies, TV
  Shows, Search, Settings and Profile, as in `apps/tv/src/shell/TopNav.tsx` (`NavKey`).
  "Profile" returns to "Who's watching?" (it deactivates the profile); sign-out and
  "remove profile" live in Settings and in the profile picker's menu (see 4.4). Screen list
  for reference: `apps/tv/src/screens/registry.ts` (onboarding, login, loginPassword,
  profiles, home, detail, player, library, search, settings); the stack router is
  `apps/tv/src/router/router.ts`. On tvOS use `TabView` plus a `NavigationStack` per tab.
- **Images (decision for M2):** `AsyncImage` has no disk cache control and no placeholder
  hook for BlurHash; options are a small own loader on `URLSession` with `URLCache`
  (Caches, purgeable) and an in-memory cache, or a library such as Nuke (MIT) – licence
  rules in section 9.
- **BlurHash decoder (decision for M2):** port the small decoder in
  `packages/ui/src/image/blurhash.ts` (Cleanfin's own code; porting rules in section 9)
  or use a package; the reference algorithm is MIT-licensed (blurha.sh). Decode off the
  main thread to a tiny image and scale it up.

### 2.5 Player behind an interface

Mirror the web split between the controller (`createPlayerController` in
`packages/core/src/player/controller.ts`) and the backend (`VideoBackend` in
`packages/core/src/player/backend.ts`). In Swift, a protocol (working name
`PlaybackEngine`) with `load(source)`, `unload()`, `play()`, `pause()`, `seek(to:)`,
`setRate(_:)`, optional audio-track switching, current time/duration and an event stream
(`loaded`, `playing`, `paused`, `waiting`, `seeked`, `timeupdate`, `ended`, `error`,
`progress`). v1 has one implementation on `AVPlayer`; a VLC/mpv engine could implement
the same protocol later. The controller (fallback stages, reporting, segments, next up)
must not know which engine runs. The event contract in `packages/core/README.md`
("`VideoBackend`") is a good template, including the rule that no event of an old source
may arrive after `load()`/`unload()`.

Mapping of AVPlayer signals to engine events (proposal; verify each in M3):

| AVFoundation signal                                                                          | Engine event                                       |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `AVPlayerItem.status == .readyToPlay` after the initial seek to `startSeconds` completed     | `loaded`                                           |
| `AVPlayer.timeControlStatus` `.playing` / `.paused` / `.waitingToPlayAtSpecifiedRate`        | `playing` / `paused` / `waiting`                   |
| completion handler of `seek(to:toleranceBefore:toleranceAfter:)`                             | `seeked`                                           |
| periodic time observer (e.g. every 0.5 s)                                                    | `timeupdate` (position + end of the loaded range)  |
| `AVPlayerItem.loadedTimeRanges` growth, `isPlaybackBufferEmpty` / `isPlaybackLikelyToKeepUp` | `progress` / stall input                           |
| `AVPlayerItemDidPlayToEndTime`                                                               | `ended`                                            |
| `AVPlayerItem.status == .failed`, `AVPlayerItemFailedToPlayToEndTime`, error log             | `error` (classify network vs decode/not supported) |

The controller's watchdogs (load, start, stall; `loadTimeoutMs`, `startTimeoutMs`,
`stallTimeoutMs` in `packages/core/src/player/types.ts`) are essential here: some
failures produce no event at all (for example audio plays but no picture appears, see
3.1 on `hev1`), so a fallback stage must also be triggered by "no progress within N s".

### 2.6 Jellyfin Swift SDK or hand-written client

Facts (checked on the GitHub page of `jellyfin/jellyfin-sdk-swift` while writing this plan;
`Package.swift` of tag 3.4.0 confirmed in review):

- Licence **MPL-2.0** (file-level copyleft; see section 9 for the obligations).
- Generated from the Jellyfin OpenAPI spec (`make update`; a SwiftPM `GenerateAPI` plugin).
  Dependencies: `Get` (HTTP client) and `swift-nio-transport-services` (Apache-2.0).
  `Package.swift`: Swift tools 6.0, iOS 16, tvOS 16, macOS 13, watchOS 9.
- The README mentions a `JellyfinClient` with `signIn`/`signOut` and a Quick Connect flow.
- Tags up to 3.4.0 were listed (dated autumn 2026), so it is maintained. **To be verified
  in M0:** which Jellyfin server version the current release is generated from, whether it
  covers the 10.11 endpoints the TV app uses (MediaSegments, Trickplay), and the licence
  header of each file (no "Incompatible With Secondary Licenses").

**Recommendation (proposal):** use the SDK for **DTOs and endpoint paths only**, wrapped by
CleanfinKit's own thin facade and domain types, as `packages/core` does with its generated
DTOs (`packages/core/src/api/generated/jellyfin-openapi.ts` is internal; the public API
exposes domain types). Reasons: it saves writing hundreds of `Codable` types, the facade
keeps the app independent of SDK churn, and swapping to hand-written requests for a single
endpoint stays possible. Reject the SDK in M0 if it does not cover 10.11, pulls in
problematic dependencies, or its generated types make `PlaybackInfo`/`DeviceProfile`
awkward; the fallback is a hand-written client for the endpoints listed in 4.13, with DTOs
generated by Apple's `swift-openapi-generator` (Apache-2.0) or written by hand.

## 3. Playback on Apple platforms

**Behavioural reference:** the web client builds a device profile from the device's
capabilities (`buildDeviceProfile` in `packages/core/src/playback/device-profile.ts`),
asks the server for a plan (`getPlaybackInfo` in
`packages/core/src/playback/playback-info.ts`), and walks fallback stages on failure
(`STAGE_OPTIONS` and `nextFallbackStage` in `packages/core/src/player/controller.ts`). The
Apple app should do the same; only the capabilities differ.

### 3.1 What AVPlayer plays directly (assumptions, verify in M3)

Everything in this subsection is an **assumption (verify in M3 on a device)**. Probe at
runtime where an API exists (`AVURLAsset.isPlayable`, `AVPlayer.eligibleForHDRPlayback`,
`AVPlayer.availableHDRModes`, `VTIsHardwareDecodeSupported`) instead of hard-coding.

| Kind      | Direct play (expected)                                                                                              | Server must remux/transcode                                                 |
| --------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Container | MP4, M4V, MOV; HLS (MPEG-TS and fMP4 segments)                                                                      | MKV, WebM, AVI, MPEG-TS as a progressive file (remux to HLS fMP4)           |
| Video     | H.264; HEVC Main/Main 10 with the `hvc1` (or Dolby Vision `dvh1`) sample entry                                      | HEVC tagged `hev1` in MP4 (see below), VP9, MPEG-2, VC-1                    |
| AV1       | Reported (not verified) only with hardware decode on A17 Pro/M3 and later; probe with `VTIsHardwareDecodeSupported` | Devices without AV1 hardware decode: transcode                              |
| Audio     | AAC, MP3, ALAC, FLAC (in MP4), AC-3, E-AC-3 incl. Atmos (JOC)                                                       | DTS, DTS-HD, TrueHD, Vorbis; Opus to be verified                            |
| HDR       | HDR10, HLG, Dolby Vision profiles 5 and 8.x in MP4/HLS fMP4 (when the display chain allows it)                      | Dolby Vision in MKV → remux to fMP4 (the TV app's default strategy `remux`) |

Notes:

- **MKV** is the common case for home libraries; expect most files to be **remuxed** (video
  and audio copied, repackaged as HLS fMP4) rather than direct-played. The device profile
  must allow HEVC and E-AC-3 to be copied into fMP4 so a 4K HDR MKV becomes a remux, not a
  transcode (see 3.2).
- **HEVC `hev1` vs `hvc1`:** AVPlayer is reported to refuse HEVC in MP4 tagged `hev1`, and
  it may fail silently (audio without picture), so the fallback stage would never be
  triggered by an error event. Plan: add a `CodecProfile` for `hevc` in `mp4,m4v,mov` with
  the condition `VideoCodecTag EqualsAny hvc1|dvh1`, so the server remuxes `hev1` files
  (jellyfin-web is said to do this for Safari – verify against its source in M3). Assumption
  (verify in M3): Jellyfin's fMP4 HLS remux tags HEVC as `hvc1`/`dvh1`.
- **DTS / TrueHD:** not decodable by AVPlayer; the server transcodes the audio and copies
  the video. Prefer a playable audio track when the item has one; the web ranking does
  exactly that (`selectAudioStream` in `packages/core/src/playback/tracks.ts` with
  `capabilities`).
- **Audio output model:** Apple platforms have no "passthrough" setting an app controls;
  tvOS decodes AC-3/E-AC-3 and sends multichannel PCM, or Atmos via Dolby MAT, to the
  receiver/TV (assumption, verify in M3). Describe Apple capabilities as **decoded** only
  (`audioPassthrough` empty) and set the channel limit explicitly, e.g. from
  `AVAudioSession.sharedInstance().maximumOutputNumberOfChannels`. TrueHD Atmos is lost
  (transcoded).
- **Dolby Vision:** the server tags copied DV video in fMP4 as `dvh1` when the HLS profile
  lists the `DOVI*` range types for `mp4` (`packages/core/README.md`, "Dolby Vision in
  containers outside `dolbyVision.containers`"). Profile 7 (dual layer) is never listed.
  Match Frame Rate / Match Dynamic Range are system settings on tvOS; whether
  `AVPlayerViewController` applies the preferred display criteria automatically
  (`appliesPreferredDisplayCriteriaAutomatically`) is an assumption to verify in M3.
- **HLS from Jellyfin:** Jellyfin's HLS playlists span the whole item, so seeks are native
  (`seekModeOf` in `packages/core/src/player/controller.ts`). Use fMP4 segments
  (`hlsSegmentContainer: 'mp4'`), `SegmentLength: 0`, `MinSegments: 1`,
  `BreakOnNonKeyFrames: false` as in `hlsProfile`.
- **Bitrate:** the web default ceiling is 400 Mbit/s (`DEFAULT_MAX_STREAMING_BITRATE`);
  the user setting caps it (presets `BITRATE_PRESETS` in `apps/tv/src/settings/model.ts`).

### 3.2 Device profile for PlaybackInfo (shape)

Build it like `buildDeviceProfile` (`packages/core/src/playback/device-profile.ts`), from an
Apple capability description with the same fields as `MediaCapabilities`
(`packages/platform/src/types.ts`): containers, per-codec video support (profiles, max
size, bit depth, level, HDR formats), decoded audio codecs (no passthrough, see 3.1),
Dolby Vision profiles/containers, per-codec channel limits, `canSwitchAudioTracks`.

- `DirectPlayProfiles`: `mp4,m4v,mov` × `h264,hevc` (+ `av1` when hardware decode exists) ×
  the decoded audio codecs.
- `TranscodingProfiles` – the **first codec in each list is the encode target**, the
  others are only copied (`hlsVideoCodecs` and `transcodeAudioCodecs` in the same file):
  - Video HLS **fMP4** first (`Container: mp4`, `Protocol: hls`): `VideoCodec: h264,hevc`
    (H.264 is encoded, HEVC only copied; `av1` only when allowed and decodable).
  - Audio: encode target first, then copy-only codecs. The web order is `ac3`/`eac3` when
    passed through, then `aac`, `mp3`, and for fMP4 `opus,flac,alac` if decoded. For Apple
    (decoded only) the M3 session decides the encode target – `aac` for stereo vs `eac3`
    for multichannel – and lists `ac3,eac3,flac,alac` as copyable.
  - HLS TS second, **`h264` only**: Apple's HLS rules require fMP4 for HEVC (assumption,
    verify in M3).
  - `MaxAudioChannels`: the web derives 8 with E-AC-3 passthrough, 6 with AC-3
    passthrough, else 2 (`transcodingProfiles`); on Apple set it explicitly from the
    output channel count (3.1).
- `CodecProfiles`: level, bit depth, resolution and `VideoRangeType` conditions per codec
  (`getSupportedVideoRangeTypes`), plus the `hvc1|dvh1` tag condition from 3.1.
- `SubtitleProfiles`: see 3.3.
- Fixed v1 values for the settings that are not exposed in v1 (`DEFAULT_SETTINGS` in
  `apps/tv/src/settings/model.ts`): Dolby Vision in MKV strategy `remux`, automatic
  burn-in `false`, rebuffer target `0` (off), codec overrides all `auto` (whatever the
  runtime probes report).
- Request body as in `getPlaybackInfo`: `SubtitleStreamIndex = -1` unless a subtitle that
  must be burned in is chosen (so the server never burns in a default), explicit
  `AudioStreamIndex` when the user picked one, `StartTimeTicks`, `MediaSourceId`.
- Fallback (`nextFallbackStage`, `STAGE_OPTIONS` in
  `packages/core/src/player/controller.ts`): the simplified picture is `direct` → `remux`
  (`EnableDirectPlay: false`) → `transcode` (no direct stream, no stream copy). Exactly: a
  failed `direct` stage goes to `remux` only when the plan was direct play; if the server
  had already chosen remux or transcode it goes straight to `transcode`; after a full
  transcode (video and audio re-encoded) nothing is left. Never fall back into a video
  transcode for network causes (`packages/core/README.md`, "Errors, recovery and
  fallback").
- **Stream URLs** (`normalizePlaybackInfo` in `packages/core/src/playback/playback-info.ts`):
  direct play / static direct stream uses `staticUrl`:
  `/Videos/{itemId}/stream.{container}?static=true&mediaSourceId=&deviceId=&Tag=&PlaySessionId=&ApiKey=`;
  remux/transcode uses the server's `TranscodingUrl` (HLS `master.m3u8`). The token is
  appended as `ApiKey` only when the URL points at the server (`absoluteUrl`); never send
  `api_key`. Assumption (verify in M3): `ApiKey` in the master URL is enough for AVPlayer's
  segment requests because Jellyfin propagates it into the playlists.

### 3.3 Subtitles

The web app asks the server for every text subtitle as external WebVTT and renders it
itself; ASS/SSA and image subtitles (PGS, VobSub, DVB) are burned in by the server
(`subtitleProfiles` in `packages/core/src/playback/device-profile.ts`), and the automatic
choice avoids burn-in unless no text equivalent exists (`autoSelectBurnIn`, default off,
`packages/core/src/playback/tracks.ts`). The external VTT URL is the stream's
`DeliveryUrl` from PlaybackInfo (`normalizePlaybackInfo`).

What AVPlayer renders natively (assumption, verify in M3): WebVTT **only inside HLS**
(subtitle renditions), `tx3g`/`mov_text` in MP4, and CEA-608/708 captions. Sidecar SRT,
ASS and PGS are not rendered.

Options:

1. **Own renderer (proposal for v1):** same profile as the web (`vtt` External, image/ASS
   Encode). Download the VTT, parse it (port of `parseWebVtt`,
   `packages/core/src/playback/webvtt.ts`) and draw cues in a SwiftUI overlay above the
   video (`AVPlayerViewController.contentOverlayView` on tvOS). Works the same for direct
   play and HLS and needs no stream restart for switching. It **must honour the system
   caption style** (MediaAccessibility, `MACaptionAppearance…` for font, size, colour,
   background) instead of the web's own subtitle style settings. Mind the offset rule for
   restart-mode streams (`subtitleUrlOffsetSeconds` in
   `packages/core/src/player/controller.ts`).
2. **HLS subtitle renditions:** `SubtitleProfile` `Method: Hls` with
   `EnableSubtitlesInManifest: true`; AVPlayer lists them as legible options and renders
   them with the system style. Only for HLS streams, not for direct-played files.
   Assumption (verify in M3): Jellyfin's WebVTT segmenting works with AVPlayer.
3. **Embedded `tx3g`** in direct-played MP4 files: rendered natively. Rare in Jellyfin
   libraries.

Burn-in stays the server fallback for PGS/VobSub/ASS in every option.

**System menus conflict:** for a direct-played file with several audio or subtitle tracks,
`AVPlayerViewController` shows its own Audio/Subtitles menus built from the asset's media
selection groups. With a custom Cleanfin menu (3.6) the M3 session must decide how to
suppress or align them (for example by deselecting/hiding the legible group); how far tvOS
allows hiding them is to be verified in M3.

### 3.4 Audio track switching

Rules from the web controller (`packages/core/README.md`, "Audio change" and "Direct play
and the audio track"):

- Direct play: switch inside the player (`AVMediaSelectionGroup` for `.audible`) only when
  the target codec is playable; otherwise restart the stream server-side with
  `AudioStreamIndex` (remux) at the current position.
- Remux/transcode (HLS): Jellyfin's HLS contains only the selected audio track, so a switch
  means a new `getPlaybackInfo` and `stopTranscoding` for the old play session.
- Map Jellyfin stream indexes to AVPlayer media options by order and language (the web
  matches `getAudioTracks()` the same way). Assumption (verify in M3): AVPlayer exposes
  embedded MP4 audio tracks in container order.

### 3.5 Resume, progress and stop reporting

Port the reporting rules in `packages/core/README.md` ("Reporting") and
`packages/core/src/playback/reporting.ts`:

- Start position: explicit, else the saved position unless below 10 s or beyond 90 % of
  the duration (`resumePositionSeconds` in `packages/core/src/player/controller.ts`).
- `POST /Sessions/Playing` (`reportPlaybackStart`) at the first real playback
  (`playing`), never earlier.
- Before that, server-encoded streams are kept alive with
  `POST /Sessions/Playing/Ping?playSessionId=` every `progressIntervalMs`
  (`pingPlaybackSession`); HLS jobs die after about 60 s otherwise.
- `POST /Sessions/Playing/Progress` (`reportPlaybackProgress`) every **10 s**
  (`progressIntervalMs` default 10000) while playing, paused or buffering, and on
  pause/resume, seeks, track changes and stream restarts.
- Start/progress body (`toProgressInfo`): `ItemId`, `MediaSourceId`, `PlaySessionId`,
  `LiveStreamId`, `PlayMethod` (`DirectPlay`/`DirectStream`/`Transcode`), `PositionTicks`,
  `IsPaused`, `IsMuted`, `VolumeLevel`, `AudioStreamIndex`, `SubtitleStreamIndex` (`-1` =
  none), `CanSeek`. Ticks: 10,000,000 per second (`packages/core/src/util/ticks.ts`).
- `POST /Sessions/Playing/Stopped` (`reportPlaybackStopped`) with `ItemId`,
  `MediaSourceId`, `PlaySessionId`, `LiveStreamId`, `PositionTicks`, `Failed`: on end (with
  the **duration** as position, so the server marks the item played), on close, when the
  app goes to the background, when another item starts, and on a final error. Only if
  start was reported.
- `DELETE /Videos/ActiveEncodings?deviceId=&playSessionId=` (`stopTranscoding`) for every
  replaced or finished server-encoded stream.
- Stop reports go through a persistent outbox and are retried later
  (`createStopReportOutbox` in `packages/core/src/player/stop-outbox.ts`); on Apple the
  outbox lives in `UserDefaults` (2.3).
- On tvOS, map the app lifecycle (`scenePhase` → background) to the controller's
  `suspend()`/`resume()` (stop reported, stream released, restart at the same position).
  Write the outbox entry first and wrap the stop request in
  `UIApplication.beginBackgroundTask` so it can finish after the app leaves the
  foreground (the web uses a `keepalive` fetch for the same purpose).

### 3.6 Player chrome on tvOS (proposal)

Use `AVPlayerViewController` (system transport bar, Siri Remote scrubbing, info panel,
system audio route UI). Cleanfin-specific parts:

- Audio/subtitle menus as `transportBarCustomMenuItems` fed from Jellyfin's track lists
  (labels like `formatTrackLabel` in `packages/core/src/playback/tracks.ts`), because a
  switch may need a server restart the system menus cannot do (conflict with the system
  menus: 3.3).
- File/stream info as a tab in `customInfoViewControllers`.
- Skip intro/recap/credits as `contextualActions` (Apple's own pattern for "Skip Intro").
- Segments on the scrub bar: `AVInterstitialTimeRange` might mark them (verify in M5).
- Next-episode card: evaluate `AVContentProposal` (tvOS "Up Next") against a custom overlay.
  The web countdown runs on **playback time** and pauses with playback (section 4.10);
  `AVContentProposal.automaticAcceptanceInterval` may run on wall-clock time (verify in
  M5). Keep the web semantics; use a custom overlay if the system one cannot.
- "Still watching?" as a modal over the paused player.

## 4. Behaviour reference (from the TV app)

Port these rules (porting is subject to the licence rule in section 9). Where a rule is a
workaround for TV browsers it is marked **(web only – exclude)**.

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
  `packages/core/src/server/address.ts`: also `.lan`, `.home`, `.internal`, `.home.arpa`,
  RFC 1918, CGNAT 100.64/10 as used by Tailscale) or when the user typed `http://`;
  otherwise `InsecureServerError` → ask the user, retry with `allowInsecure`.
- Errors in order of precedence: insecure, too old (`ServerTooOldError`), not Jellyfin
  (404 on the info path or missing `Id`/`Version`), unreachable.
- Recent addresses: up to 8, most recent first (`MAX_RECENT_ADDRESSES`,
  `packages/core/src/profiles/store.ts`), offered on the server screen
  (`apps/tv/src/screens/onboarding/ServerScreen.tsx`).
- **App Transport Security (decision inputs for M1; all assumptions, verify in Apple's
  documentation):**
  - `NSAllowsLocalNetworking` covers unqualified host names and `.local` only – not
    `.lan`, `.home`, `.internal`, `.home.arpa`, CGNAT/Tailscale addresses or a public host
    the user consented to; coverage of IP literals is unverified.
  - AVFoundation media loads are governed by `NSAllowsArbitraryLoadsForMedia`.
  - If any of the narrower keys is present, `NSAllowsArbitraryLoads` is ignored.
  - `NSAllowsArbitraryLoads` requires a justification in App Review.
  - **Recommendation:** `NSAllowsArbitraryLoads` only, justification "user-hosted media
    servers on home networks"; the UI keeps preferring https (as the web connect order
    does) and keeps the insecure-server prompt.
  - iOS/macOS show a local network permission prompt and need
    `NSLocalNetworkUsageDescription`; whether tvOS applies the same prompt is to be
    verified in M1.

### 4.2 Minimum server version

`MIN_SERVER_VERSION = '10.11.0'`; versions compared numerically, pre-releases before their
release (`compareVersions`, `isSupportedServerVersion` in
`packages/core/src/server/version.ts`). Checked at connect time.

### 4.3 Auth and Quick Connect

- Header: `MediaBrowser Client="Cleanfin", Device="…", DeviceId="…", Version="…"`, plus
  `Token="…"` only when a token exists; every value percent-encoded
  (`buildAuthorizationHeader`, `packages/core/src/http/authorization.ts`; client name in
  `CLIENT_INFO`, `apps/tv/src/bootstrap.ts`).
- **Device id and name:** Jellyfin binds access tokens to the device id
  (`packages/core/src/device.ts`), so the id must survive as long as the tokens: generate a
  UUID once and store it in the **Keychain next to the tokens**, so a reinstall that keeps
  Keychain items does not split them (whether Keychain items survive app deletion on tvOS
  is to be verified in M1). Device name: `UIDevice.current.name`, which is generic on
  iOS 16+ without a special entitlement (verify the tvOS behaviour in M1).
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
  `{address}/web/#/quickconnect?code=123456`; sub-path installs keep their path; no link
  for loopback hosts. Only the address and the code go into the QR code – never the secret
  or a token.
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
  a newer version is never overwritten. Apple storage: 2.3.
- Start screen (`decideStartScreen`, `apps/tv/src/session/start-screen.ts`): no profiles →
  onboarding; otherwise always "Who's watching?", even if a profile was active last time.
  Root changes: selected/switched → home; active profile removed → profiles; last profile
  gone → onboarding (`rootScreenForChange`).
- Sign-out / remove: removing a profile on "Who's watching?" revokes its token in the
  background (`POST /Sessions/Logout`, best effort), clears its expired mark and removes it
  at once (`remove` in `apps/tv/src/screens/profiles/ProfilesScreen.tsx`); signing out from
  Settings does the same for the active profile (`signOut` in
  `apps/tv/src/session/context.tsx`: logout errors are ignored, local removal is what
  matters). Remove the Keychain token and the per-profile keys (2.3) too.
- Appearance (`ProfileAppearance`, `PROFILE_COLORS`) is not in v1; v1 shows the server's
  user image (`/UserImage`, see 4.9), else a neutral gradient from the name.

### 4.5 Home

Every list request sends the parameters of `listParams`
(`packages/core/src/library/queries.ts`): `userId`, `fields` (presets `CARD_FIELDS`,
`ROW_FIELDS`, `EPISODE_FIELDS` in `packages/core/src/library/fields.ts`),
`enableImageTypes=Primary,Backdrop,Thumb,Logo` (`LIST_IMAGE_TYPES`), `imageTypeLimit=1`,
`enableUserData=true`. Without them the items come back without image tags, BlurHashes or
watch progress.

Rows, in this order (`apps/tv/src/screens/home/HomeScreen.tsx`, the `sources` list around
line 140), with queries in `apps/tv/src/data/queries.ts` (`ROW_LIMIT`):

| Row                                                 | Query                                                                                                                 | Limit | Tile      |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----- | --------- |
| Continue Watching                                   | `GET /UserItems/Resume`, `mediaTypes=Video` (`getResumeItems`, `packages/core/src/library/queries.ts`)                | 24    | landscape |
| Next Up                                             | `GET /Shows/NextUp`, `enableResumable=false`, `enableRewatching=false`, `disableFirstEpisode=false` (`getNextUp`)     | 24    | landscape |
| My List                                             | `GET /Items` `isFavorite=true`, types Movie+Series, fields Overview+Genres (`useFavorites`)                           | 40    | poster    |
| New in &lt;library&gt; (per movies/tvshows library) | `GET /Items/Latest?parentId=`, `groupItems=true`; movie libraries restricted to `Movie` (`latestQueryOptions`)        | 20    | poster    |
| Collections                                         | `GET /Items` `BoxSet`, `sortBy=DateCreated,SortName` with one `sortOrder=Descending` for both keys (`useCollections`) | 20    | poster    |

- Libraries come from `GET /UserViews` (`getLibraries`) in the user's order; only
  `movies`/`tvshows` libraries get a "New in" row (`latestLibraries`,
  `apps/tv/src/screens/home/rows.ts`).
- Empty rows and failed rows without data are hidden; overall state content / loading /
  error / empty (`buildHomeRows`, `homeState`, same file). Error and empty states offer
  "Try Again" and "Switch Profile" (`apps/tv/src/screens/home/HomeScreen.tsx`).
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

- `GET /Items/{id}?userId=` returns all fields (`getItem`,
  `packages/core/src/library/queries.ts`); without `userId` there is no user data. Show
  the list item as placeholder until details arrive (`useItemDetails`,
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
- States: loading skeletons; empty library ("No Movies Yet" / "No TV Shows Yet"); no
  matches for the filters ("Nothing Matches" with "Reset Filters"; texts in
  `apps/tv/src/i18n/en.ts`, namespace `library`); error with retry; a failed page retries
  after 4 s (`PAGE_RETRY_MS`).

### 4.8 Search

`apps/tv/src/screens/search/`:

- One request per group – movies, shows, episodes, collections – in parallel, 20 each
  (`runSearch` in `data.ts`, `GROUP_LIMIT` in `results.ts`); a failing group is left out;
  only if every group fails does the search show an error.
- One character → `nameStartsWith`; two or more → `searchTerm` (`searchRequest`).
- Ranking within and across groups (`matchScore`, `buildGroups`): exact 100, prefix 80,
  word prefix 60, contains 40; episodes and collections get a small penalty.
- Debounce 250 ms (`SEARCH_DEBOUNCE_MS`, `controller.ts`); before typing, "Recently added"
  suggestions (20, `SUGGESTIONS_LIMIT`); recent searches per profile, up to 8
  (`MAX_RECENT`, `recent.ts`); no hits → an empty state naming the query.
- On tvOS use the system search keyboard (`.searchable` / `UISearchController`) instead of
  the web's own keyboard **(web only – exclude** `packages/ui/src/keyboard/`**)**.

### 4.9 Images

- URL shape (`buildImageUrl`, `packages/core/src/images/urls.ts`):
  `/Items/{id}/Images/{type}[/{index}]?tag=&maxWidth=&maxHeight=&fillWidth=&fillHeight=&quality=`
  (index only for backdrops > 0). Image URLs carry **no token**. User avatars:
  `/UserImage?userId=&tag=` (`getUserAvatarUrl`).
- Fallback chains, verbatim from the doc comment of `resolveItemImage` (same file):
  - `Primary`: own → parent (e.g. season) → series poster
  - `Thumb` (16:9): own thumb → episode still → parent/series thumb → own backdrop →
    parent backdrop (with `preferSeriesArt`: series thumb and backdrop before the episode
    still)
  - `Backdrop`: own backdrop → parent/series backdrop
  - `Logo`: own → parent/series logo
- Tile rules (`apps/tv/src/data/images.ts`): an episode on a poster tile shows its show's
  poster (`posterImage`); landscape tiles use Thumb else backdrop and know whether the art
  already carries the title (`landscapeImage`, `isThumb`), so no logo is drawn on top.
- Request images at the displayed size (times the focus scale) with `fillWidth`/
  `fillHeight` or `maxWidth`, quality 85 tiles, 70 backdrops, 90 logos (`IMAGE_SIZE`,
  `IMAGE_QUALITY`). On Apple platforms multiply by the screen scale; sizes in points do
  not transfer one to one.
- BlurHash placeholders come with the item (`getItemBlurHash`); decoder and image cache:
  2.4.

### 4.10 Player

All in `packages/core/src/player/controller.ts` unless noted; the full contract is in
`packages/core/README.md`, section "Player".

- **Track defaults** (`selectDefaultTracks`, `packages/core/src/playback/tracks.ts`):
  preferred audio language, ranked by playability on the device; subtitle modes
  `off` / `always` / `forcedOnly` / `foreignAudio`; the app maps its setting `on` to
  `always` (`apps/tv/src/player/settings.ts`, `playerSettingsFrom`); a missing subtitle
  language means the UI language.
- **Stream fallback**: see 3.2 (simplified `direct` → `remux` → `transcode`). Network
  errors and stalls reload the same stage up to 3 times with backoff 0 s, 2 s, 4 s … max
  15 s (`MAX_BACKOFF_MS`), budget refilled after 30 s of playback
  (`RECOVERY_RESET_SECONDS`). Watchdogs: load 30 s (60 s for server-encoded streams),
  start 20 s, stall 30 s.
- **Seek target kept until playback really arrives**: while a native seek is pending, the
  shown position stays at the target; positions that look like the old position are
  ignored (`isStaleSeekPosition`, `SEEK_SNAP_SECONDS = 5`, safety valve `SEEK_ACCEPT_MS =
15_000`). Partly a TV-pipeline workaround; AVPlayer's seek completion handler is more
  reliable, but keep the rule "UI shows the target until the seek completed".
- **Rebuffer** (`rebufferTargetSeconds` in `packages/core/src/player/types.ts`, buffer-hold
  constants `HOLD_*` in the controller): after a stall, optionally hold until N s are
  buffered. Off by default and an advanced setting → **not in v1** (fixed `0`); AVPlayer's
  `automaticallyWaitsToMinimizeStalling` covers the default case.
- **Progress reporting**: see 3.5 (10 s cadence, ping before start, stop outbox).
- **Errors**: the player shows "Reconnecting… (n of m)" while the same stage is reloaded,
  and a final error with "Try Again" (`retry()`) and Back (`apps/tv/src/screens/player/ErrorOverlay.tsx`,
  texts `apps/tv/src/player/error-text.ts`).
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
  (`apps/tv/src/player/html-video-backend.ts`, `apps/tv/src/player/hls-engine.ts`), the
  paused-before-ended quirk (`END_PAUSE_WINDOW_SECONDS`), own scrubbing model with
  key-repeat steps (`packages/core/src/player/scrubber.ts`; the Siri Remote and
  AVPlayerViewController scrub natively), Magic Remote pointer handling, webOS Back
  handling.

### 4.11 Settings (v1 subset)

From `apps/tv/src/settings/model.ts` (`DEFAULT_SETTINGS`):

| Setting                                                                                                                    | Default                               | v1                                           |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | -------------------------------------------- |
| UI language                                                                                                                | `auto` (system), en / de              | yes (follow system; optional override)       |
| Audio language                                                                                                             | `null` = original/default             | yes                                          |
| Subtitle language                                                                                                          | `null` = UI language                  | yes                                          |
| Subtitle mode                                                                                                              | `forcedOnly` (off / on / forced only) | yes                                          |
| Subtitle style                                                                                                             | medium, white, shadow, low            | no: the system caption style applies (3.3)   |
| Autoplay next episode                                                                                                      | on                                    | yes                                          |
| Still watching?                                                                                                            | 3 (0/2/3/4)                           | yes                                          |
| Max bitrate                                                                                                                | automatic (presets 120 … 4 Mbit/s)    | yes                                          |
| Reduce motion                                                                                                              | system                                | follow the system setting                    |
| Sign out, server/profile info                                                                                              | –                                     | yes                                          |
| Theme music                                                                                                                | off                                   | no (later)                                   |
| Navigation sounds                                                                                                          | on                                    | no (decision)                                |
| Advanced: DV in MKV `remux`, codec overrides `auto`, automatic burn-in `false`, rebuffer `0`, stats overlay, sound backend | see file                              | no (decision); fixed to these defaults (3.2) |

Settings are stored versioned with migrations (`SETTINGS_VERSION`, `SETTINGS_MIGRATIONS`):
unreadable data becomes defaults, data from a newer version is read but not written.

### 4.12 Internationalisation

English and German (`LOCALES`, `FALLBACK_LOCALE = 'en'` in
`apps/tv/src/i18n/translator.ts`); English dictionary `apps/tv/src/i18n/en.ts` is the
source of keys, German in `apps/tv/src/i18n/de.ts`; plurals use CLDR categories
(`apps/tv/src/i18n/types.ts`). On Apple platforms use a String Catalog (`.xcstrings`) with
the same texts (copying them is porting, section 9); texts are short ("read from 3 m
away", header of `en.ts`).

### 4.13 Endpoints used (checklist for the SDK decision)

- Server and auth: `/System/Info/Public`, `/QuickConnect/Enabled`,
  `/QuickConnect/Initiate`, `/QuickConnect/Connect`,
  `/Users/AuthenticateWithQuickConnect`, `/Users/Public`, `/Users/AuthenticateByName`,
  `/Users/Me`, `/Sessions/Logout`.
- Library: `/UserViews`, `/UserItems/Resume`, `/Shows/NextUp`, `/Items/Latest`, `/Items`,
  `/Items/{id}`, `/Items/{id}/Similar`, `/Items/{id}/LocalTrailers`, `/Shows/{id}/Seasons`,
  `/Shows/{id}/Episodes`, `/Genres`, `/Years`, `/UserFavoriteItems/{id}`,
  `/UserPlayedItems/{id}` (`packages/core/src/library/user-data.ts`).
- Images: `/Items/{id}/Images/{type}[/{index}]`, `/UserImage`.
- Playback: `/Items/{id}/PlaybackInfo`, `/Videos/{id}/stream.{container}` (static),
  the server's `TranscodingUrl`, subtitle `DeliveryUrl`, `/MediaSegments/{id}`,
  `/Sessions/Playing`, `/Sessions/Playing/Progress`, `/Sessions/Playing/Stopped`,
  `/Sessions/Playing/Ping`, `DELETE /Videos/ActiveEncodings`.

## 5. Not in v1, and later

**Deliberately not in v1 (decision):** navigation sounds; profile customisation (name,
colour, avatar choice); advanced settings (codec overrides, Dolby Vision in MKV strategy,
passthrough switch, automatic burn-in, rebuffer target, sound backend, playback stats
overlay); theme music. Their v1 values are fixed (3.2).

**Later:**

- iPhone/iPad app, then Mac app (shared CleanfinKit; platform navigation and player chrome).
- Top Shelf extension on tvOS (Continue Watching / Next Up).
- Trickplay thumbnails while scrubbing (`packages/core/src/playback/trickplay.ts`).
- Per-playback quality switch in the player (`apps/tv/src/player/quality.ts`).
- A second playback engine (VLC/mpv) behind `PlaybackEngine` for formats the server should
  not have to touch (licence rules in section 9 apply).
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
  minimum-size rules in `BRAND.md`. Assumption (verify in M6): current Xcode creates tvOS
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

### 7.1 Test strategy

- **Unit tests in CleanfinKit** (`swift test`), ported from the web tests next to each
  module (e.g. `packages/core/src/server/server.test.ts`).
- **Network:** an injected transport protocol (or a `URLProtocol` stub) instead of real
  requests, like the web's `packages/core/src/testing/mock-fetch.ts`.
- **Fixtures:** JSON responses recorded once from the demo server (read-only endpoints)
  plus DTOs ported from `packages/core/src/testing/fixtures.ts`. Record PlaybackInfo
  responses for direct play, remux and transcode from the owner's own server (the demo
  library has no MKV/DTS/HDR material); strip tokens and user ids before committing.
- **Time:** a fake clock for timers and polling, as in
  `packages/core/src/testing/player-fakes.ts` (`PlayerClock`), and a fake
  `PlaybackEngine` for the controller tests.
- **UI:** a few XCUITest smoke tests on the tvOS simulator (launch, focus reaches every
  control); the rest is manual against the demo server.

### 7.2 Milestones

Every milestone ends with: unit tests green (`swift test` / `xcodebuild test`), a build for
the tvOS simulator, a short manual check against the demo server, and an independent
review pass. Use the public demo server `https://demo.jellyfin.org/stable` (user `demo`,
empty password); never sign out there and avoid writing play state where possible
(mark-as-watched, favourites). Playback checks that report progress, and everything that
needs MKV, DTS or HDR material, run on the owner's own server.

| #   | Scope                                                                                                                                                                                                          | Done when (testable)                                                                                                                                                                                                                                                                                                                                                            | Verify in the simulator                                                                     | Verify on a device                                                              |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| M0  | Xcode project, tvOS target, `CleanfinKit` with test target, xcconfig signing, SDK spike (2.6), storage check (2.3), OS minimum check (1), optional lint/format, CI workflow drafted (not enabled)              | Empty app launches; `swift test` and `xcodebuild test` pass; no team id in git; SDK, storage and OS-minimum findings recorded in this file                                                                                                                                                                                                                                      | Placeholder screen                                                                          | Runs on an Apple TV via Xcode with the local team id                            |
| M1  | Server screen, connect order, insecure prompt + ATS (4.1), login (Quick Connect with QR, password), profile store with Keychain tokens and device id, "Who's watching?", sign-out/remove, expired-session flow | Ported tests from `packages/core/src/server/server.test.ts`, `packages/core/src/auth/auth.test.ts`, `packages/core/src/profiles/store.test.ts` pass; a test fills the profile store to 8 recent addresses and 20 profiles and asserts the encoded size stays within the 2.3 budget                                                                                              | Connect with `demo.jellyfin.org/stable`, password sign-in; relaunch shows "Who's watching?" | Quick Connect approved from a phone via the QR code; relaunch keeps the profile |
| M2  | Top tab bar, home rows and hero, details (movie/show/episode/collection), images with BlurHash and cache, error/empty/offline states, refresh after return                                                     | Row order and queries as in 4.5 (unit test on the row builder with fixtures); the show page opens on the season/episode from `initialSeasonId`/`initialEpisodeIndex`; every tile and button has a VoiceOver label; every control reachable by focus (XCUITest); airplane-mode launch shows the error state with retry                                                           | Home shows the demo library; details open from every row                                    | Scrolling smooth, focus natural, Reduce Motion removes zoom/travel              |
| M3  | Player: capabilities probe, device profile, PlaybackInfo, AVPlayer engine, fallback stages, resume, reporting, audio/subtitle selection                                                                        | Unit tests assert the plan (method, URL kind, stage sequence) for recorded PlaybackInfo responses of direct play, remux and transcode; reporting test checks start-after-playing, 10 s progress and stop with duration on a fake clock; on the owner's server: an MP4/H.264 file direct-plays, an MKV remuxes, a DTS-only file plays with transcoded audio, text subtitles show | Play a demo movie; switch audio and subtitles                                               | 4K HDR / Dolby Vision / Atmos files on the owner's server                       |
| M4  | Libraries (sort, filter, paging) and search                                                                                                                                                                    | Unit tests for `libraryQuery`-equivalent sort keys/tie-breakers and for search request/ranking (`searchRequest`, `buildGroups` cases)                                                                                                                                                                                                                                           | Browse and search the demo library                                                          | Siri Remote text input and dictation                                            |
| M5  | Skip intro, next-up card with countdown and "Watch Credits", still watching?                                                                                                                                   | Tracker tests ported from `packages/core/src/playback/segments.test.ts` and `packages/core/src/playback/next-up.test.ts` pass on a fake clock                                                                                                                                                                                                                                   | Episode with segments (owner's server) or mocked segments                                   | A real series with intro/outro segments                                         |
| M6  | Polish, German localisation, app icon, settings screen (v1 subset), accessibility pass, TestFlight                                                                                                             | No untranslated key in English or German (String Catalog shows 100 %); VoiceOver reads every screen in a sensible order; Reduce Motion honoured; Bold Text / larger caption styles do not clip; TestFlight build installed by a tester                                                                                                                                          | Full walkthrough in both languages with VoiceOver on                                        | TestFlight install on a tester's Apple TV                                       |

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
  tokens or passwords in the repo; fixtures are scrubbed; the demo server credentials are
  public. Keep `xcuserdata` out of git.
- **Licence header** in every Swift file (proposal):
  `// SPDX-License-Identifier: GPL-3.0-only` plus
  `// Additional permission: see apple/LICENSE-APP-STORE.md`.
- **Bundle identifier:** set in `Base.xcconfig` as a variable (`PRODUCT_BUNDLE_IDENTIFIER`),
  value open (section 10).
- **Planned CI (documented, not created):** `.github/workflows/apple.yml` on a macOS
  runner, triggered on push/PR with `paths: ['apple/**']`; steps: select Xcode,
  `swift test --package-path apple/CleanfinKit`, `xcodebuild … CODE_SIGNING_ALLOWED=NO build
test` for the tvOS simulator. The existing `ci.yml` stays as is.
- **Planned releases:** tags `apple-v*` (e.g. `apple-v0.1.0`) for Apple builds; the TV app
  keeps `v*`. The release workflow listens to `tags: ['v*']`, which does not match
  `apple-v…`; re-check before the first Apple tag. TestFlight uploads stay manual (Xcode
  Organizer) until signing secrets for CI are decided.

## 9. Licence

- All code under `apple/` is **GPL-3.0-only** like the rest of the repository (`LICENSE`).
- `apple/LICENSE-APP-STORE.md` adds a GPLv3 section 7 **additional permission** for
  conveying the contents of `apple/` through the App Store and TestFlight. It also covers
  material from other parts of this repository to the extent it is adapted or translated
  into `apple/`. Contributions to `apple/` are accepted under GPL-3.0-only with this
  permission (`CONTRIBUTING.md`).
- **Porting rule:** a Swift port of the TypeScript logic, tests, the WebVTT parser, the
  BlurHash decoder or the i18n texts is arguably a derived work of that code, which is
  GPL-3.0-only **without** the permission. The permission can only be granted by the
  copyright holders of the ported code, and the repository has more than one human
  contributor. Only port code whose copyright holders have agreed; get that agreement in
  writing before the first TestFlight build (open decision 11). Until then, port only
  code written by the owner.
- **Third-party code in `apple/`:** the permission can only be granted by Cleanfin's
  copyright holders, so a plain GPL dependency would block App Store distribution. Allowed:
  MIT, BSD, Apache-2.0, and MPL-2.0 (file-level, without "Incompatible With Secondary
  Licenses"); GPL code only if its authors grant the same App Store permission. Plain
  GPL/LGPL/AGPL third-party code is not allowed in `apple/` (this also rules out VLC/mpv
  builds under those licences for a later second engine unless their terms change).
- **Obligations:** list all third-party components and their licences in the app's
  acknowledgements; for MPL-2.0 components (e.g. the Jellyfin Swift SDK) also tell
  recipients where the MPL-covered source is available (MPL-2.0 section 3.2), e.g. with a
  link to the package's repository and version.
- The permission text is not legal advice; have it reviewed before the first App Store
  submission (TestFlight external testing also goes through Apple review).

## 10. Open decisions

Decide in the planning step of the local session (and record the answers here):

1. Bundle identifier (and App Group / Keychain access group if Top Shelf comes later).
2. Team id handling (local xcconfig as proposed) and who owns signing.
3. Minimum OS versions (proposal in section 1; check dropped devices).
4. App Store / TestFlight name ("Cleanfin" availability) and the subtitle line.
5. Jellyfin Swift SDK vs hand-written client (2.6).
6. Plain Xcode project vs XcodeGen/Tuist.
7. Subtitle approach for v1 (own renderer vs HLS renditions) and how to handle the system
   Audio/Subtitles menus (3.3).
8. Next-up UI: `AVContentProposal` vs custom overlay (3.6).
9. App Transport Security keys and justification (4.1).
10. Device id in the Keychain (proposed, 4.3) and device name source.
11. Written agreement from every contributor of code to be ported into `apple/` before the
    first TestFlight build (section 9).
12. Image loading/caching (own loader vs a library) and the BlurHash decoder (port vs
    package) (2.4).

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
