# Contributing to Cleanfin

Thanks for your interest. Bug reports, device reports and pull requests are welcome.
Please open an issue first for larger changes so we can agree on the approach.

## Prerequisites

- **Node.js 22.12 or newer** (`engines` in `package.json`; CI uses Node 22).
- **pnpm 10.28.0**, pinned in `package.json` → `packageManager`. With Corepack:
  `corepack enable`.
- A Jellyfin server **10.11 or newer** for anything beyond unit tests. The public demo
  server `https://demo.jellyfin.org/stable` (user `demo`, empty password) works.

## Setup

```sh
git clone https://github.com/TheRealFloatDev/Cleanfin.git
cd Cleanfin
pnpm install
pnpm dev                 # http://localhost:5173
```

Keys in the browser: arrows, Enter (OK), Escape/Backspace (Back), Space (play/pause).
`Ctrl+Shift+D` or `F9` toggles the debug overlay in dev builds. The component preview
(`pnpm --filter @cleanfin/ui dev`) runs without a server.

## Checks

CI (`.github/workflows/ci.yml`) runs these on every push and pull request. Run them before
opening a PR:

```sh
pnpm lint            # ESLint (incl. eslint-plugin-compat for Chromium 79) + CSS check
pnpm format:check    # Prettier; `pnpm format` fixes formatting
pnpm typecheck
pnpm test
pnpm build           # browser, webOS and Tizen builds + bundle verification
pnpm --filter @cleanfin/webos package   # .ipk
pnpm --filter @cleanfin/tizen package   # unsigned .wgt
```

## Rules for old TV browsers

The app has to run on LG webOS 6 (Chromium 79), and the TV builds target Chromium 68
(webOS 5). Most of this is enforced by tooling:

- **Syntax target:** the TV builds use `target: 'chrome68'` (`apps/tv/vite.config.ts`),
  the browser build `chrome79`. `apps/tv/scripts/verify-bundle.mjs` (run by `pnpm build`)
  fails on syntax newer than the target.
- **Web APIs:** `eslint-plugin-compat` checks against `chrome 79` (`browserslist` in the
  root `package.json`). Note that it does not check Chromium 68; see "Older engines" in
  [apps/tv/README.md](apps/tv/README.md).
- **CSS:** `packages/ui/scripts/check-css.mjs` (part of `pnpm lint`) rejects features
  Chromium 79 lacks, among them flex `gap`/`row-gap`/`column-gap`, `aspect-ratio`,
  `inset`, logical shorthands, `:focus-visible`, `:is()`/`:where()`/`:has()`, container
  queries and CSS nesting. Use the layout helpers from `@cleanfin/ui` instead.
- **Animate only `transform` and `opacity`.** The `animate()` helper in `@cleanfin/ui`
  only accepts those keyframes; for CSS transitions this is a review rule. See "Motion
  rules" in [packages/ui/README.md](packages/ui/README.md).
- **One classic bundle:** webOS loads the app from `file://`, so the build emits a single
  classic (non-module) script with no dynamic imports or code splitting.
  `verify-bundle.mjs` checks this too.
- `@cleanfin/core` must stay free of DOM and platform code (enforced by ESLint).

## Testing on a TV

See "Install on an LG TV" in the [README](README.md#install-on-an-lg-tv-developer-mode):
build with `pnpm package:webos`, install with `ares-install`, and debug with
`pnpm exec ares-inspect --device tv --app dev.cleanfin.app --open` (from `apps/webos`).
The playback info overlay (Settings → Advanced, or long press OK in the player) shows how
a stream is played (direct play, remux or transcode), the codecs and dropped frames;
include it in playback reports. For Tizen see [apps/tizen/README.md](apps/tizen/README.md).

## Pull requests

- Keep PRs small and focused on one change.
- Add or update tests for behaviour changes (Vitest, next to the code).
- Describe how you tested it, including the device (TV model, webOS/Tizen version) or
  browser. If you could not test on a TV, say so.
- Do not commit build output, packages (`.ipk`, `.wgt`) or local env files.
- User-facing text goes through the i18n dictionaries (`apps/tv/src/i18n/en.ts` and
  `de.ts`).

## License

Cleanfin is licensed under [GPL-3.0-only](LICENSE). By submitting a contribution you agree
that it is licensed under the same terms (inbound = outbound).

Contributions to the native Apple apps in `apple/` are licensed under GPL-3.0-only **with**
the additional permission in [apple/LICENSE-APP-STORE.md](apple/LICENSE-APP-STORE.md),
which allows distribution through Apple's App Store and TestFlight (inbound = outbound). By
contributing to `apple/` you agree to that permission for your contribution. Code or texts
ported into `apple/` from other parts of the repository (for example TypeScript logic
translated to Swift) need the agreement of their copyright holders to the same permission;
third-party code in `apple/` must use a licence that allows App Store distribution (MIT,
BSD, Apache-2.0, MPL-2.0; see [apple/PLAN.md](apple/PLAN.md#9-licence)).
