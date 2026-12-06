# Cleanfin

A calm, content-first [Jellyfin](https://jellyfin.org) client for TVs, inspired by the
Apple TV app: dark, minimal, artwork-driven, smooth motion, and easy to use with a remote.

First target is LG webOS 6 (Chromium 79) via Developer Mode. The same web UI will also
run in the browser and on Samsung Tizen.

**Status: early development.** Nothing usable yet.

## Repository layout

```
packages/
  core/       UI- and DOM-free logic: Jellyfin API, auth, profiles, playback decisions
  platform/   Platform interface + adapters (browser, webOS, later Tizen)
  focus/      Spatial navigation engine + Solid bindings
  ui/         Design tokens, motion system, Solid components
apps/
  tv/         The SolidJS app (Vite), built as a single classic script for Chromium 79
  webos/      appinfo.json, icons and .ipk packaging
```

Workspace packages are consumed as TypeScript source; Vite bundles everything in `apps/tv`.

## Development

Requirements: Node.js 22, pnpm 10.

```sh
pnpm install
pnpm dev            # dev server for apps/tv (http://localhost:5173)
pnpm lint           # ESLint incl. Chromium 79 API compat check
pnpm typecheck
pnpm test           # Vitest, all packages
pnpm build          # production build of apps/tv (verified: one classic script, no ES2020+ syntax)
pnpm package:webos  # build + apps/webos/dist/dev.cleanfin.app_<version>_all.ipk
```

The UI is designed on a fixed 1920×1080 stage that is scaled to the viewport, so all
sizes are in px for 1080p.

## Installing on an LG TV (Developer Mode)

1. Create an account on [webostv.developer.lge.com](https://webostv.developer.lge.com),
   install the **Developer Mode** app from the LG Content Store on the TV, sign in, turn on
   _Dev Mode Status_ and _Key Server_, and restart the TV.
2. The webOS CLI is a dev dependency of `apps/webos`; run it via `pnpm exec`:

   ```sh
   cd apps/webos
   pnpm exec ares-setup-device            # add the TV: its IP, port 9922, user "prisoner"
   pnpm exec ares-novacom --device tv --getkey   # enter the passphrase shown in the Developer Mode app
   ```

3. Build, package and install:

   ```sh
   pnpm package:webos
   cd apps/webos
   pnpm exec ares-install --device tv dist/dev.cleanfin.app_0.0.1_all.ipk
   pnpm exec ares-launch --device tv dev.cleanfin.app
   pnpm exec ares-inspect --device tv --app dev.cleanfin.app --open   # remote DevTools
   ```

**Dev Mode sessions expire.** The Developer Mode app shows a remaining session time
(initially 1000 hours). Open it and press _Extend_ regularly; if the session runs out,
Dev Mode is turned off and sideloaded apps, including Cleanfin, are removed.

## License

[GPL-3.0](LICENSE)
