<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/wordmark.svg">
    <img src="assets/brand/wordmark-mono-black.svg" alt="Cleanfin" height="56">
  </picture>
</h1>

[![CI](https://github.com/TheRealFloatDev/Cleanfin/actions/workflows/ci.yml/badge.svg)](https://github.com/TheRealFloatDev/Cleanfin/actions/workflows/ci.yml)
[![License: GPL-3.0-only](https://img.shields.io/badge/license-GPL--3.0--only-blue.svg)](LICENSE)

A calm, content-first [Jellyfin](https://jellyfin.org) client for TVs, built for the remote.
Its main target is LG webOS, installed through LG's Developer Mode (no root, no jailbreak).

![Home screen](docs/screenshots/home.jpg)

|                                                   |                                                      |
| ------------------------------------------------- | ---------------------------------------------------- |
| ![Who's watching?](docs/screenshots/profiles.jpg) | ![Details](docs/screenshots/details.jpg)             |
| ![Movie library](docs/screenshots/library.jpg)    | ![Player with controls](docs/screenshots/player.jpg) |
| ![Search](docs/screenshots/search.jpg)            | ![Settings](docs/screenshots/settings.jpg)           |

The UI is a web app (SolidJS + TypeScript) on a fixed 1920×1080 stage. The same code runs
in a desktop browser and is packaged for Samsung Tizen (untested, see below).

**Status:** early development (0.0.x releases); expect rough edges.

## Features

- **Sign-in:** server address with an on-screen keyboard, Quick Connect (code or QR code
  for your phone) or password; several profiles ("Who's watching?"); expired sessions can
  be signed in again.
- **Profiles:** name and color per profile, or the server's profile picture; stored in
  Cleanfin only, not on the server.
- **Home:** hero, Continue Watching, Up Next, latest movies and shows, context menu (long
  press OK), Magic Remote pointer.
- **Details:** movies, shows with seasons and episodes, cast, file info, shared-element
  transition from the tile artwork, optional theme music.
- **Libraries:** movie and show grids with sorting, genre filter, collections.
- **Search:** on-screen keyboard or Bluetooth/USB keyboard, grouped live results.
- **Player:** direct play, remux or transcode depending on the device profile;
  HDR10/HLG/Dolby Vision; audio and subtitle selection; chapters; trickplay previews while
  seeking; skip intro; quality for the current playback in the player panel; next-episode
  card with countdown, "Play Now" and "Watch Credits"; "Are you still watching?" prompt
  after several episodes in a row without a button press; a plain pause hides the
  controls and dims the still frame after 30 s; playback info overlay (stream
  statistics); progress and stop reporting.
- **Settings:** language (English, German), optional navigation sounds (on/off, volume),
  playback (Autoplay Next Episode, Still Watching?, maximum bitrate), subtitle style with
  preview; advanced: codec overrides, Dolby Vision in MKV strategy, rebuffering (after a
  stall, wait for 10, 20 or 30 s of buffer; off by default), device info.

## Supported devices

| Device                                              | Status                                                                                                      |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| LG OLED A1 (OLED55A19LA), webOS 6, Chromium 79      | **Tested** on a real TV                                                                                     |
| Other LG TVs, webOS 5 (Chromium 68) and older/newer | Untested. The TV build targets `chrome68` with a few polyfills, so webOS 5 should load; reports are welcome |
| Samsung Tizen                                       | Packaged as an unsigned `.wgt`, **not tested on any device** (see [apps/tizen](apps/tizen/README.md))       |
| Desktop browser (Chrome, Edge, Firefox, Safari)     | Used for development                                                                                        |

**Server:** Jellyfin **10.11 or newer**. Older servers are rejected at sign-in.

## Install on an LG TV (Developer Mode)

Developer Mode is LG's official way to install your own apps. The TV and your computer
must be on the same network.

### 1. Get the package

- **Download** the `.ipk` from the [Releases](https://github.com/TheRealFloatDev/Cleanfin/releases)
  page (also attached as an artifact to every CI run), or
- **build it from source** (Node.js 22.12+ and pnpm 10, see [CONTRIBUTING.md](CONTRIBUTING.md)):

  ```sh
  pnpm install
  pnpm package:webos      # → apps/webos/dist/dev.cleanfin.app_<version>_all.ipk
  ```

### 2. Enable Developer Mode on the TV

1. Create a free account at [webostv.developer.lge.com](https://webostv.developer.lge.com).
2. Install the **Developer Mode** app from the LG Content Store on the TV, open it and
   sign in with that account.
3. Switch **Dev Mode Status** to _ON_; the TV restarts. Open the app again and switch
   **Key Server** to _ON_. The app shows the TV's IP address and a six-character
   passphrase.

### 3. Install with LG's CLI

LG's webOS CLI (`ares-*` commands) is a dev dependency of `apps/webos`, so after
`pnpm install` you can run it from there. If you only downloaded the `.ipk`, install the
CLI globally instead (`npm install -g @webos-tools/cli`) and drop the `pnpm exec` prefix.

```sh
cd apps/webos
pnpm exec ares-setup-device -a tv -i "host=192.168.1.50" -i "port=9922" -i "username=prisoner" -i "default=true"
pnpm exec ares-novacom --device tv --getkey         # enter the passphrase from the Developer Mode app
pnpm exec ares-device --device tv --system-info     # connection test
pnpm exec ares-install --device tv dist/dev.cleanfin.app_<version>_all.ipk
pnpm exec ares-launch --device tv dev.cleanfin.app
```

Replace the IP address with your TV's. `ares-setup-device` without arguments asks for the
values interactively. Cleanfin then also appears in the TV's app bar.

Remote DevTools (console, network, performance):

```sh
pnpm exec ares-inspect --device tv --app dev.cleanfin.app --open
```

Without `--open` the URL is only printed; open it in Chrome/Chromium.

**Update:** install the new `.ipk` with `ares-install` (it replaces the old version).
**Remove:** `pnpm exec ares-install --device tv --remove dev.cleanfin.app`.

### The Developer Mode session expires

LG grants a session of up to 1000 hours (about 41 days); the remaining time is shown in
the Developer Mode app under _Remain Session_. When it runs out, the TV turns Developer
Mode off at the next restart and **removes all side-loaded apps, including Cleanfin**.
Open the Developer Mode app regularly and press **Extend** (the TV must be online; an
expired session cannot be extended). From the command line:

```sh
pnpm exec ares-launch --device tv com.palmdts.devmode -p "extend=true"
```

After a reinstall, servers and profiles have to be set up again. The device ID is derived
from the LG hardware ID on first start (if the TV returns it within 600 ms), so it stays
the same across reinstalls.

## Tizen

`pnpm package:tizen` builds an **unsigned** `.wgt` (`apps/tizen/dist/`). Samsung TVs only
install signed widgets; signing requires your own Samsung certificate. Nothing has been
verified on Samsung hardware yet. See [apps/tizen/README.md](apps/tizen/README.md) for
signing and installation steps and the list of open points.

## Known device notes

Things learned on the tested LG A1 that may matter on other TVs:

- **UI sounds** play through `HTMLAudioElement`. WebAudio was silent on the tested TV, so
  the `auto` sound backend picks the audio element on webOS and Tizen (Settings → Advanced
  lets you switch).
- **Screensaver / OLED protection** is left to the TV: webOS has no public API to suppress
  its screensaver, which stays away during full-screen playback and appears when paused
  or in menus. After 30 s of pause the player also hides its controls and dims the frame.
- **webOS version detection:** the A1 reports `platformVersionMajor` 3 (its firmware
  major, not the webOS version), so Cleanfin derives the webOS version from the Chromium
  version in the user agent first.
- **Expired tokens from `file://`:** Jellyfin sometimes sends a 401 without CORS headers,
  which the app sees as a network error. Cleanfin probes the token to tell "signed out"
  from "server unreachable".
- **Magic Remote:** a press sends `keydown(OK)` → `click` → `keyup(OK)`; the click is
  ignored so one press is one action.
- **No system keyboard:** the app renders its own keyboard and has no `<input>` elements,
  so the webOS IME never opens.
- **Codecs:** DTS is never reported to the server by default (it can be forced in
  Settings → Advanced → Codecs). Dolby Vision in MKV is remuxed by default because webOS
  before 25 does not play it as Dolby Vision.

The media capability table per webOS version and its sources are in
[packages/platform/README.md](packages/platform/README.md).

## Development

```sh
pnpm install
pnpm dev                # Vite dev server for apps/tv: http://localhost:5173
```

The app needs a Jellyfin server. The public demo server works for trying it out:
`https://demo.jellyfin.org/stable` (user `demo`, empty password). Use the arrow keys,
Enter (OK), Escape/Backspace (Back) and Space (play/pause); the mouse acts as the Magic
Remote pointer. In development builds `Ctrl+Shift+D` or `F9` toggles a debug overlay
(FPS, input mode, focus, router stack).

`apps/tv/scripts/dev-profile.mjs` and `apps/tv/scripts/dev-player-profile.mjs` print a
ready profile for a server, so screens behind the sign-in can be opened directly in the dev
build (details in the scripts). The UI component preview runs without any server:
`pnpm --filter @cleanfin/ui dev`.

| Command              | Purpose                                                                                  |
| -------------------- | ---------------------------------------------------------------------------------------- |
| `pnpm dev`           | Dev server (apps/tv)                                                                     |
| `pnpm lint`          | ESLint incl. Chromium 79 API check, CSS check for Chromium 79                            |
| `pnpm typecheck`     | TypeScript in all packages and tooling                                                   |
| `pnpm test`          | Vitest, all packages                                                                     |
| `pnpm format:check`  | Prettier (`pnpm format` writes)                                                          |
| `pnpm build`         | Browser build (`apps/tv/dist`), webOS and Tizen builds (`apps/tv/build/*`), bundle check |
| `pnpm package:webos` | Build + `.ipk` (`apps/webos/dist`)                                                       |
| `pnpm package:tizen` | Build + unsigned `.wgt` (`apps/tizen/dist`)                                              |
| `pnpm package`       | Build + both packages                                                                    |

`pnpm --filter @cleanfin/webos icons` regenerates the TV icons and splash image from
`assets/brand/` (the splash is copied from the PNG exports; the webOS icons and the Tizen
icon are rendered with Playwright's Chromium).

**CI** (`.github/workflows/ci.yml`) runs lint, format, typecheck, tests, build and
packaging on every push and pull request, and attaches the `.ipk`, the `.wgt` and the web
build as artifacts.

**Releases:** pushing a tag `v1.2.3` starts `.github/workflows/release.yml`. It writes the
version from the tag into `package.json`, `appinfo.json` and `config.xml`
(`pnpm version:stamp`), builds, and attaches the `.ipk` and `.wgt` to a GitHub release.
Tags with a `-` (e.g. `v1.0.0-rc.1`) become pre-releases; the TV packages then get
`1.0.0`.

## Project structure

```
packages/
  core/       Logic without UI/DOM: Jellyfin API, sign-in, profiles, device profile, player state machine
  platform/   Platform interface + adapters (browser, webOS, Tizen): keys, storage, codecs
  focus/      Spatial navigation (D-pad, pointer, key repeat) + Solid bindings
  ui/         Design tokens, motion, Solid components, on-screen keyboard
apps/
  tv/         The app (Vite): screens, router, player, settings, i18n (en/de)
  webos/      appinfo.json, icons, .ipk packaging
  tizen/      config.xml, icon, .wgt packaging
apple/        Native Apple apps (planned, Swift/SwiftUI, outside the pnpm workspace; see apple/PLAN.md)
assets/brand/ Logo (SVG, PNG exports) and brand rules (BRAND.md)
docs/         README screenshots
```

## Architecture

- Workspace packages are consumed as TypeScript sources; Vite bundles everything in
  `apps/tv` into **one classic script** (no `type="module"`, no dynamic imports), because
  webOS loads the app from `file://`.
- Three builds: browser (`dist/`, with hls.js, Chromium 79), webOS and Tizen
  (`build/webos`, `build/tizen`: without hls.js, since TVs play HLS natively; syntax for
  Chromium 68 plus small polyfills). `apps/tv/scripts/verify-bundle.mjs` checks this.
- `@cleanfin/core` decides between direct play, remux and transcoding based on the device
  capabilities from `@cleanfin/platform` and drives playback; `apps/tv` provides the
  `<video>` backend and the UI.
- Focus and input go through `@cleanfin/focus` (own key repeat, long press OK, Magic
  Remote); the building blocks come from `@cleanfin/ui`.

Details: [core](packages/core/README.md) · [platform](packages/platform/README.md) ·
[focus](packages/focus/README.md) · [ui](packages/ui/README.md) ·
[tv](apps/tv/README.md) · [tizen](apps/tizen/README.md)

## Contributing

Issues and pull requests are welcome. Reports from TVs other than the LG A1 are
especially useful. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Disclaimer

Cleanfin is an independent, unofficial client. It is not affiliated with, endorsed by or
sponsored by the Jellyfin project, LG Electronics or Samsung. Jellyfin, LG, webOS, Samsung
and Tizen are trademarks of their respective owners. The screenshots show the public
Jellyfin demo server and its library; the films and artwork belong to their respective
rights holders.

## License

[GPL-3.0-only](LICENSE)

The planned native Apple apps in [`apple/`](apple/README.md) are additionally permitted to be
distributed through Apple's App Store and TestFlight, see
[apple/LICENSE-APP-STORE.md](apple/LICENSE-APP-STORE.md).
