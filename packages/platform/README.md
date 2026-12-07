# @cleanfin/platform

Platform interface and adapters: key mapping, back/exit, storage, device info,
media capabilities, pointer state and app lifecycle. One adapter per platform:

| Platform        | Adapter                 | Status                                                                  |
| --------------- | ----------------------- | ----------------------------------------------------------------------- |
| Browser/desktop | `createBrowserPlatform` | complete                                                                |
| LG webOS        | `createWebosPlatform`   | complete, target webOS 6 (Chromium 79), table up to 25                  |
| Samsung Tizen   | `createTizenPlatform`   | browser adapter + Tizen keys/exit/screensaver, **untested on a device** |

No dependency on other `@cleanfin/*` packages. Everything that touches globals
takes an injectable `window` (and `userAgent`, Luna client, media probe) so it is
testable in jsdom.

## Public API

```ts
import { createPlatform } from '@cleanfin/platform';

const platform = createPlatform(); // detects webOS / Tizen / browser

window.addEventListener('keydown', (e) => {
  const action = platform.mapKey(e); // 'up' | 'select' | 'back' | 'playPause' | … | null
  if (action) {
    e.preventDefault(); /* dispatch */
  }
});

platform.pointerVisible.subscribe((visible) => {
  /* hover mode on/off */
});
platform.visibility.subscribe((state) => {
  if (state === 'hidden') player.pauseAndReport();
});

const { deviceId, deviceName } = await platform.getDeviceInfo(); // Jellyfin auth header
const caps = await platform.getMediaCapabilities(); // device-profile input
platform.storage.set('key', 'value'); // prefixed localStorage
platform.exit(); // after own exit dialog
```

| Export                                                                                    | Purpose                                                                    |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `Platform` and related types (`types.ts`)                                                 | The contract the app codes against                                         |
| `detectPlatform(ua?, window?)`                                                            | `'webos' \| 'tizen' \| 'browser'` (globals first, shape-checked; then UA)  |
| `createPlatform({ window?, userAgent?, force?, capabilityOverrides? })`                   | Detects and creates the adapter                                            |
| `createBrowserPlatform(opts)` / `createWebosPlatform(opts)` / `createTizenPlatform(opts)` | Individual adapters; all have `dispose()`                                  |
| `WebosPlatform.getSystemInfo()`                                                           | Model, firmware, webOS version (+ how detected), UHD – for a stats overlay |
| `createLunaClient`, `LunaError`                                                           | Luna call wrapper on `PalmServiceBridge` with timeout                      |
| `WEBOS_CAPABILITY_TABLE`, `resolveWebosCapabilities`, `capabilityEntryFor`                | Capability data per webOS version                                          |
| `WebosCapabilityOverrides`, `DEFAULT_WEBOS_CAPABILITY_OVERRIDES`                          | Switches for unverifiable claims (DTS, passthrough, DV P8, audio tracks)   |
| `normalizeDolbyVision`, `supportsAudioTrackSwitching`                                     | Capability post-processing / feature detection used by the adapters        |
| `applyCodecOverrides(caps, o)`, `withCodecOverrides(platform, o)`, `CodecOverrides`       | Per-codec force on/off (settings → Advanced → Codecs), see Overrides       |
| `mapKeyEvent`, `editableKind`, `WEBOS_KEY_CODES`, `TIZEN_KEY_CODES`                       | Key mapping building blocks                                                |
| `createValue`, `createWebStorage`, `createLocalStorage`, `createMediaProbe`               | Small helpers                                                              |

### Interface extensions (compared to the initial scaffold)

All additions are optional fields or new members; nothing was renamed.

- `Platform.visibility: Subscribable<'visible' | 'hidden'>` – the player must pause
  and report progress when the TV app goes to the background (webOS: Home button,
  app switch; browser: tab hidden). `webOSRelaunch` also sets `'visible'`.
- `VideoCodecSupport.maxLevel?` – H.264 level 5.1 vs. HEVC level 5.1 are essential
  for the device profile; Jellyfin numbering (H.264 ×10, HEVC ×30, AV1 `seq_level_idx`).
- `VideoCodecSupport.hdr?` – which range formats each codec carries (DV only on HEVC,
  no HDR on H.264).
- `MediaCapabilities.dolbyVision?: { profiles, containers }` – DV profile 5/8 and the
  containers in which DV is decoded as DV (MP4/TS on webOS < 25).
- `MediaCapabilities.audioMaxChannels?` – e.g. FLAC limited to 2 channels on webOS.
- `MediaCapabilities.canSwitchAudioTracks?` – whether the player can switch the audio
  track of a direct-played file (`video.audioTracks`); absent = `false` in core.

`MediaCapabilities` and its parts are a structural copy of the input type of core's
device-profile builder (`packages/core/src/playback/capabilities.ts`); both must be
changed together. Level numbering, DV profiles (never 7) and DV containers follow
core's documentation.

### Invariants of `getMediaCapabilities()`

Both adapters pass their result through `normalizeDolbyVision`:

- `'dolbyVision'` is in `hdr` if and only if `dolbyVision` is set with at least one
  profile and one container. Core ignores `'dolbyVision'` without `dolbyVision`
  (non-DV display), so an incomplete DV claim is removed completely.
- If DV is removed (overrides, failed probes, FHD panel), `'dolbyVision'` is also
  removed from every `video[].hdr`. Per-codec `hdr` only lists formats of the
  global `hdr`; an emptied list is dropped (SDR only).
- DV profiles are sorted and deduplicated; profile 7 is never reported.

`canSwitchAudioTracks` is always set: webOS from the capability table (see below),
browser/Tizen by feature detection (`'audioTracks' in HTMLVideoElement.prototype`;
desktop Chromium only exposes it behind a flag, so usually `false`).

## Keys

`mapKey` returns `null` for keys it does not handle, for Ctrl/Alt/Meta combos
(browser shortcuts), and for keys that edit text when the event target is an
editable control. The target is `event.composedPath()[0]` when available (sees
into shadow roots), else `event.target`. Editable means: `input` of a text type,
`input` of type number/range/date/time/datetime-local/month/week, `textarea`,
`select`, contenteditable (property or attribute) and `role="textbox"`;
`readonly`/`disabled` inputs and textareas do not count. In editable controls only
Back and media keys stay mapped, plus Up/Down in single-line text inputs (and
single-line `role="textbox"`) so the user can leave the field. Number/range/date
inputs keep Up/Down because the arrows change their value.

`keyCode` is used as a fallback when `key` is empty, `Unidentified` or `Dead`
(common for TV remote buttons). Table lookups use own properties only, so keys
such as `toString` map to `null`.

| Action             | webOS remote (keyCode) | Tizen (keyCode) | Keyboard (`key`)               |
| ------------------ | ---------------------- | --------------- | ------------------------------ |
| up/down/left/right | 38 / 40 / 37 / 39      | same            | Arrow keys                     |
| select             | 13 (OK)                | 13              | Enter                          |
| back               | **461**                | **10009**       | Escape, Backspace, BrowserBack |
| play               | 415                    | 415             | MediaPlay                      |
| pause              | 19                     | 19              | MediaPause                     |
| playPause          | 179 ¹                  | 10252           | MediaPlayPause, **Space**, `k` |
| stop               | 413                    | 413             | MediaStop                      |
| fastForward        | 417                    | 417             | MediaFastForward, `l`          |
| rewind             | 412                    | 412             | MediaRewind, `j`               |

¹ Not in LG's tables; standard `MediaPlayPause` code some BT/CEC devices send.
LG's codes (37–40, 13, 461, 415, 19, 413, 417, 412, colour keys 403–406) are
verified against the webOS TV "Magic Remote" guide. Colour keys are intentionally
unmapped. A USB/BT keyboard on the TV also works via the keyboard column.

**Space → `playPause`, not `select`:** the mapping is context-free, and Space as
play/pause is what desktop users expect from video sites. Outside the player the
app may treat `playPause` like `select`. Letter shortcuts (`j`/`k`/`l`, YouTube
convention) never fire in text fields.

## Pointer

- **Browser:** mouse movement → `true`, any non-modifier key → `false`. Debounced:
  `mousemove` without movement (synthetic, fired when content scrolls under a still
  cursor) and moves within 300 ms after a key press are ignored.
- **webOS:** `cursorStateChange` on `document`, `event.detail.visibility`
  (documented in the webOS "System UI Visibility" guide). The system hides the
  Magic Remote cursor on D-pad input and fires the event, so no key heuristics.
  Initial value from `webOSSystem.cursor.visibility` if present.

## Storage and device id

`localStorage` with the prefix `cleanfin:`. If accessing it throws (blocked) or it
is missing, values are kept in memory only. If it is merely full (the probe write or
a later write throws), it stays the backend for **reading** – the stored device id
and login data survive – and values that cannot be written are kept in an in-memory
overlay. In both cases `storage.persistent` is `false`.

Device id: stored id first (never changes once stored, Jellyfin binds tokens to it).
`loadOrCreateDeviceId` re-reads the storage after creating an id asynchronously and
prefers an id stored in the meantime. On first run:

- Browser: random 128-bit `cf-<hex>` (`crypto.getRandomValues`, Math.random fallback).
- webOS: `lg-<hash>` from the LGUDID (`luna://com.webos.service.sm/deviceid/getIDs`,
  `idType: ['LGUDID']`), hashed with a Cleanfin salt so the raw hardware id never
  reaches the server. Same id after reinstall (Developer Mode apps get removed when
  the dev session expires). Falls back to `cf-<hex>` if the call fails **or does not
  answer within the startup limit (600 ms)**. The fallback id is stored and stays:
  a late LGUDID answer is ignored, and on later starts the stored id wins (the
  LGUDID is then not even requested). Only if storage is not persistent does the
  first run wait up to the full Luna timeout, since a random id would change on
  every start there. Consequence: if Luna is slow on the very first start (or after
  a reinstall), the device id is random rather than hardware-derived. LG asks apps
  to get user consent before using this API (personal information); disable with
  `useHardwareId: false` if that becomes a concern.

Device name: browser `"Chrome on Linux"` from the UA; webOS `"LG " + modelName` from
Luna `getSystemInfo` if it answered in time (fallback `webOSSystem.deviceInfo.modelName`,
then `"LG webOS TV"`). Later `getDeviceInfo()` calls pick up a late Luna answer; the
id never changes.

## Luna calls and permissions

| Call                                                                                                               | Used for         | Fallback                               |
| ------------------------------------------------------------------------------------------------------------------ | ---------------- | -------------------------------------- |
| `luna://com.webos.service.tv.systemproperty/getSystemInfo` `{keys: [modelName, firmwareVersion, sdkVersion, UHD]}` | model, UHD flag  | `webOSSystem.deviceInfo`, generic name |
| `luna://com.webos.service.sm/deviceid/getIDs` `{idType: ['LGUDID']}`                                               | stable device id | random id                              |

Both are public webOS TV APIs (no special permission for Developer-Mode apps is
documented). LG's ACG guide assigns them to the groups `systemconfig.query`
(`getSystemInfo`) and `deviceinfo.query` (`deviceid/getIDs`), so
`apps/webos/appinfo.json` declares `"requiredACG": ["systemconfig.query",
"deviceinfo.query"]` (a test in `apps/webos` keeps it in sync). Per the guide the field
is ignored up to webOS 25, honoured on webOS 26 and required for store submission from
webOS 27; `ares-package` warns without it. LG's Device Unique ID page asks for user
consent before reading the LGUDID. Both calls are guarded (timeout, fallback), so a
refusal only costs the hardware-derived id / the model name. **Verify on the TV** that
both succeed for a Developer-Mode app (see "Testing on the TV" below).

No other Luna service is called. Not needed and therefore not used: `webOSTV.js`
(`webOS.deviceInfo` would need four more ACG groups), Wake Lock / screensaver services,
the system keyboard (the app renders its own; there are no `<input>` elements, so the
system IME never opens).

Both calls start when the adapter is created. Every call has a 3 s timeout
(`lunaTimeoutMs`) and the bridge is cancelled after the answer or the timeout.
`getDeviceInfo()` and `getMediaCapabilities()` wait for Luna at most
`startupTimeoutMs` (default 600 ms, `DEFAULT_STARTUP_TIMEOUT_MS`) and then continue
with local data (`webOSSystem.deviceInfo`, user agent); a Luna answer that arrives
later only refines subsequent calls (capabilities are cached once Luna has answered).
`getSystemInfo()` waits for the full Luna result.

## Screensaver

- **webOS:** `setScreensaverEnabled` is a no-op on purpose. LG's "Screensaver" guide:
  the screensaver does not appear while video plays full screen; in pause it appears
  after the idle timeout, which is desired (OLED burn-in). There is no public
  suppression API, and LG staff state Wake Lock is not supported on webOS TV.
- **Browser:** Screen Wake Lock API when present (Chromium 84+, feature-detected; not
  on Chromium 79), re-acquired after the tab becomes visible again or after the
  system released it (`release` event). No lock is requested after `dispose()`; a
  lock granted after `dispose()` is released immediately.

## Tizen

`createTizenPlatform` is the browser adapter (probed capabilities, pointer, storage,
Wake Lock fallback) with the Tizen key table plus, all feature-detected:

- `tizen.tvinputdevice.registerKey()` at start for `TIZEN_MEDIA_KEYS` (MediaPlayPause,
  MediaPlay, MediaPause, MediaStop, MediaFastForward, MediaRewind; only keys listed by
  `getSupportedKeys()`), unregistered on `dispose()`. `registeredKeys` lists what worked.
- `exit()`: `tizen.application.getCurrentApplication().exit()`, else `window.close()`.
- `setScreensaverEnabled()`: `webapis.appcommon.setScreenSaver(SCREEN_SAVER_OFF/ON)`
  (needs `$WEBAPIS/webapis/webapis.js`, which the Tizen build includes), else Wake Lock.

Device name stays `Samsung Tizen TV` (`webapis.productinfo` is not used). No Tizen
capability table: HEVC/HDR/DV/passthrough are only reported if `canPlayType`/MSE say so.
Tested only against fakes; nothing is verified on a Samsung TV.

## Media capabilities (webOS)

`WEBOS_CAPABILITY_TABLE` holds one entry per webOS version (4, 5, 6, 22, 23, 24, 25).
The version comes from `webOSSystem.deviceInfo.platformVersionMajor` (7 → 22, 8 → 23 …),
else the Chromium major in the UA (53 → 4, 68 → 5, 79 → 6, 87 → 22, 94 → 23, 108 → 24,
120 → 25), else `sdkVersion`, else 6. Unknown newer versions use the newest entry.

Each claim records its evidence (`lg-av-spec`, `lg-product-spec`, `jellyfin-web`,
`assumption`). Claims with a `probe` are kept only if `canPlayType` or
`MediaSource.isTypeSupported` accepts one of the MIME types. Claims without a probe are
kept regardless because `canPlayType` under-reports on webOS (jellyfin-web ignores it
for HEVC and Opus). Luna `UHD: false` caps video to 1080p and drops HDR (only if Luna
answers within the startup limit; otherwise the UHD table applies).

### Overrides

Claims that cannot be verified at runtime are switched by `capabilityOverrides`
(`createWebosPlatform({ capabilityOverrides })` or `createPlatform({ capabilityOverrides })`),
meant to be set from the app's advanced settings. A failed direct play costs more
than an audio transcode, so only well-founded assumptions default to on.
Capabilities are cached per adapter: re-create it after a change.

| Field                  | Default | Effect                                                                          |
| ---------------------- | ------- | ------------------------------------------------------------------------------- |
| `dts`                  | `false` | Report DTS decoding (any webOS version, no probe – the user asserts it)         |
| `passthrough`          | `true`  | Report AC3/EAC3 passthrough (product spec sheet; documented assumption)         |
| `dolbyVisionProfile8`  | `true`  | Report DV profile 8 without a probe (jellyfin-web; documented assumption)       |
| `canSwitchAudioTracks` | `true`  | Report audio-track switching from webOS 4 (jellyfin-web; documented assumption) |

Per-codec overrides work on any adapter: `withCodecOverrides(platform, { video: { hevc: true },
audio: { dts: true, ac3: false } })` returns a platform whose `getMediaCapabilities()` passes
through `applyCodecOverrides` (same platform when nothing is overridden). Forcing a codec off
removes it from decoding and passthrough and drops the Dolby Vision profiles it carries;
forcing a video codec on adds a conservative 4K entry (HDR10 for 10-bit). The result is
normalized again (`normalizeDolbyVision`).

Result for **webOS 6 / OLED55A19LA**:

| Item          | Value                                                                         | Evidence                                                                                                                  |
| ------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Containers    | mp4, mkv, ts, hls (+ webm only if probed)                                     | LG AV format 6.0; HLS: LG streaming spec                                                                                  |
| H.264         | high/main/baseline, 3840×2160, 8-bit, L5.1                                    | LG (4K@30p, 50 Mbps), level per jellyfin-web                                                                              |
| HEVC          | main, main 10, 3840×2160, L5.1, HDR10/HLG/DV                                  | LG (2160p@60p, 60 Mbps); L5.1 derived                                                                                     |
| VP9           | profile 0 (LG); profile 2 10-bit HDR only if `vp09.02` probes                 | profile 2 = **assumption**, runtime-gated                                                                                 |
| AV1           | main 10-bit 4K L5.1, **only if probe passes**                                 | LG lists AV1 from webOS 5; runtime-gated                                                                                  |
| Audio decode  | aac, mp3, ac3, eac3, opus, flac (2 ch), pcm; vorbis only if probed            | LG; Opus per jellyfin-web                                                                                                 |
| DTS           | **no** (opt-in via `overrides.dts`)                                           | jellyfin-web disables DTS for webOS 5–22. LG's 6.0 AV page still lists DTS in MKV – contradiction, treat as not supported |
| TrueHD        | **no**                                                                        | not listed by LG                                                                                                          |
| Passthrough   | ac3, eac3 (Atmos = E-AC-3 JOC); off via `overrides.passthrough`               | A1 spec: Dolby Atmos, eARC on HDMI 3; app passthrough **to verify**                                                       |
| HDR           | HDR10, HLG, Dolby Vision                                                      | A1 spec sheet (HDR10 Pro, HLG, Dolby Vision IQ)                                                                           |
| DV profiles   | 8 (unless `overrides.dolbyVisionProfile8: false`), 5 (if probed)              | jellyfin-web behaviour; **verify**                                                                                        |
| DV containers | mp4, ts (mkv from webOS 25)                                                   | jellyfin-web; **DV in MKV to verify**                                                                                     |
| Audio tracks  | switchable (`canSwitchAudioTracks`); off via `overrides.canSwitchAudioTracks` | jellyfin-web assumes working `HTMLMediaElement.audioTracks` on webOS ≥ 4; not in LG docs – **verify**                     |
| Max bitrate   | not set                                                                       | LG's 60 Mbps is a guarantee, not a hard limit                                                                             |

Other versions: webOS 4 – no AV1. webOS 5/22/23/24 – same as 6. webOS 25 – DV also
in MKV. DTS is never reported by default on any version, even if `canPlayType`
accepts it (jellyfin-web trusts the probe on webOS 4 and 23+; we do not). 24/25
Chromium numbers are assumptions.

Sources: webostv.developer.lge.com "AV Format on webOS TV 5.0/6.0", "Streaming
Protocol and DRM", "Magic Remote", "System UI Visibility", "Back Button",
"Screensaver", "TV Device Information", "Device Unique ID"; LG product page
OLED55A19LA; jellyfin-web `src/scripts/browserDeviceProfile.js` (reference only).

## Testing on the TV

1. Install via `pnpm package:webos` and `ares-install`, open DevTools with
   `ares-inspect --app dev.cleanfin.app`.
2. In the console (the app exposes the platform as needed, or create one):
   `await platform.getSystemInfo()`, `await platform.getDeviceInfo()`,
   `await platform.getMediaCapabilities()`.
3. Log `platform.mapKey(e)` and `e.keyCode`/`e.key` for every remote button;
   watch `pointerVisible` while moving the Magic Remote / pressing arrows; press
   Home and relaunch the app to see `visibility` flip.
4. Play the test matrix (HEVC HDR10, DV P5/P8 in MP4 and MKV, EAC3 Atmos, DTS,
   TrueHD, AV1, VP9 P2) and compare with the table above. Switch audio tracks in a
   multi-audio MKV/MP4 (`video.audioTracks`) to check `canSwitchAudioTracks`.
5. The adapter swallows Luna errors, so check both calls directly in the console
   (`returnValue`, and `errorCode`/`errorText` on failure).
   `localStorage.getItem('cleanfin:deviceId')` starts with `lg-` (hardware id) or `cf-`
   (random: Luna too slow or refused).

   ```js
   function luna(uri, params) {
     var b = new PalmServiceBridge();
     b.onservicecallback = function (m) {
       console.log(uri, m);
     };
     b.call(uri, JSON.stringify(params));
   }
   luna('luna://com.webos.service.sm/deviceid/getIDs', { idType: ['LGUDID'] });
   luna('luna://com.webos.service.tv.systemproperty/getSystemInfo', { keys: ['modelName', 'UHD'] });
   ```
